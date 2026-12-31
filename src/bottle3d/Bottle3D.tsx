import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PanResponder, View } from 'react-native';
import { createBottleRenderer, type Frame } from './renderer';

type Props = {
  /** fill fraction, 0..1 */
  level: number;
  width: number;
  height: number;
  /** see through the wall (default) or solid white like the real bottle */
  xray?: boolean;
  /** drag to spin */
  interactive?: boolean;
  reduceMotion?: boolean;
  onTap?: () => void;
  /** horizontal shift of the bottle, for layouts where it isn't centred */
  shiftX?: number;
  /** render resolution relative to the screen */
  quality?: number;
  /** set to true by the parent while it is being scrolled */
  scrolling?: { current: boolean };
};

/**
 * Drawn only when something changes (water level, x-ray, a drag), then the GPU rests: a still bottle
 * costs nothing. While animating: ~60 fps, or ~30 fps while the page scrolls.
 */
const MIN_FRAME_MS = 15;
const SCROLL_FRAME_MS = 31;
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));

export function Bottle3D({ level, width, height, xray = true, interactive = true, reduceMotion = false, onTap, shiftX = 0, quality = 0.75, scrolling }: Props) {
  const gl = useRef<ExpoWebGLRenderingContext | null>(null);
  const renderer = useRef<ReturnType<typeof createBottleRenderer> | null>(null);
  const [failed, setFailed] = useState(false);
  const raf = useRef(0);
  const focused = useRef(true);
  const target = useRef({ level, xray, reduceMotion });
  const tap = useRef(onTap);

  /** Simulation state. Lives in a ref: animating never re-renders React. */
  const sim = useRef({
    last: 0,
    lvl: level,
    lvlV: 0,
    yaw: -0.5,
    yawV: 0,
    drag: false,
    agit: 0,
    frame: { time: 0, level, xray: 0, yaw: 0, leanX: 0, leanZ: 0, slopeX: 0, slopeZ: 0, ripple: 0, bubbles: 0 } as Frame,
  }).current;

  const step = useCallback(
    (dt: number) => {
      const t = target.current;
      const f = sim.frame;
      if (t.reduceMotion) {
        sim.lvl = t.level;
        f.level = t.level;
        f.xray = t.xray ? 1 : 0;
        f.yaw = sim.yaw;
        f.slopeX = f.slopeZ = f.leanX = f.leanZ = f.ripple = f.bubbles = 0;
        return;
      }
      f.time += dt;
      // water level: soft spring with a little overshoot
      sim.lvlV += ((t.level - sim.lvl) * 16 - sim.lvlV * 6.2) * dt;
      sim.lvl += sim.lvlV * dt;
      const moving = Math.min(1, Math.abs(sim.lvlV) * 1.6);
      sim.agit += (Math.max(moving, Math.min(1, Math.abs(sim.yawV) * 0.12)) - sim.agit) * Math.min(1, dt * (moving > sim.agit ? 8 : 1.1));
      // spin with inertia
      if (!sim.drag) {
        sim.yaw += sim.yawV * dt;
        sim.yawV *= Math.exp(-dt * 1.7);
      }
      // still water: flat surface, ripples only while the level is changing
      f.leanZ = f.leanX = f.slopeX = f.slopeZ = 0;
      f.level = clamp(sim.lvl, 1);
      f.xray += ((t.xray ? 1 : 0) - f.xray) * Math.min(1, dt * 3.2);
      f.yaw = sim.yaw;
      f.ripple = sim.agit * 1.2;
      f.bubbles = sim.agit * 0.9;
    },
    [sim],
  );

  const drawOnce = useCallback(() => {
    const g = gl.current;
    if (!g || !renderer.current) return;
    renderer.current.render(sim.frame, g.drawingBufferWidth, g.drawingBufferHeight);
    g.endFrameEXP();
  }, [sim]);

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
  }, []);

  const start = useCallback(() => {
    if (raf.current || !gl.current) return;
    sim.last = 0;
    const loop = (now: number) => {
      if (!focused.current || !gl.current) {
        raf.current = 0;
        return;
      }
      const elapsed = now - sim.last;
      const lively =
        sim.drag ||
        Math.abs(sim.yawV) > 0.02 ||
        Math.abs(sim.lvlV) > 0.002 ||
        Math.abs(target.current.level - sim.lvl) > 0.001 ||
        sim.agit > 0.01 ||
        Math.abs((target.current.xray ? 1 : 0) - sim.frame.xray) > 0.005;
      if (!lively) {
        // settled: draw the final still frame and stop until something changes
        sim.lvl = target.current.level;
        sim.lvlV = 0;
        sim.agit = 0;
        sim.yawV = 0;
        step(0);
        drawOnce();
        raf.current = 0;
        return;
      }
      if (elapsed >= (scrolling?.current ? SCROLL_FRAME_MS : MIN_FRAME_MS)) {
        // two sub-steps keep the springs stable and identical at either rate
        const dt = sim.last ? Math.min(0.05, elapsed / 1000) : 0.016;
        step(dt / 2);
        step(dt / 2);
        sim.last = now;
        drawOnce();
      }
      if (target.current.reduceMotion) raf.current = 0;
      else raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
  }, [drawOnce, scrolling, sim, step]);

  useEffect(() => {
    target.current = { level, xray, reduceMotion };
    tap.current = onTap;
    start();
  }, [level, xray, reduceMotion, onTap, start]);

  // only animate while the screen is visible
  useFocusEffect(
    useCallback(() => {
      focused.current = AppState.currentState !== 'background';
      start();
      const app = AppState.addEventListener('change', (s) => {
        focused.current = s === 'active';
        if (focused.current) start();
      });
      return () => {
        focused.current = false;
        stop();
        app.remove();
      };
    }, [start, stop]),
  );

  const onContextCreate = useCallback(
    (ctx: ExpoWebGLRenderingContext) => {
      stop();
      try {
        renderer.current = createBottleRenderer(ctx);
        gl.current = ctx;
        step(0.016);
        drawOnce();
        start();
      } catch (e) {
        console.warn('Bottle3D', e);
        setFailed(true);
      }
    },
    [drawOnce, start, step, stop],
  );

  useEffect(
    () => () => {
      stop();
      gl.current = null;
      renderer.current = null;
    },
    [stop],
  );

  const pan = useMemo(() => {
    let startYaw = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => interactive,
      onMoveShouldSetPanResponder: (_, g) => interactive && Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderTerminationRequest: () => true,
      onPanResponderGrant: () => {
        startYaw = sim.yaw;
        sim.drag = true;
        sim.yawV = 0;
        start();
      },
      onPanResponderMove: (_, g) => {
        sim.yaw = startYaw + g.dx * 0.012;
        sim.yawV = g.vx * 10;
        start();
      },
      onPanResponderRelease: (_, g) => {
        sim.drag = false;
        if (Math.abs(g.dx) < 6 && Math.abs(g.dy) < 6) {
          tap.current?.();
        }
      },
      onPanResponderTerminate: () => {
        sim.drag = false;
      },
    });
  }, [interactive, sim, start]);

  if (failed) return <View style={{ width, height }} />;

  // rendered a bit smaller, then scaled up: keeps the frame rate high on mid-range GPUs
  const w = Math.round(width * quality);
  const h = Math.round(height * quality);
  return (
    <View style={{ width, height }} {...(interactive ? pan.panHandlers : {})} accessible accessibilityRole="image" accessibilityLabel={`กระบอกน้ำ เหลือ ${Math.round(level * 100)} เปอร์เซ็นต์`}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: (width - w) / 2 + shiftX,
          top: (height - h) / 2,
          width: w,
          height: h,
          transform: [{ scale: 1 / quality }],
        }}
      >
        <GLView style={{ flex: 1 }} onContextCreate={onContextCreate} msaaSamples={0} />
      </View>
    </View>
  );
}
