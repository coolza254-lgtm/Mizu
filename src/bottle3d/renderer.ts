import { BODY, CAM, fillHeight, LID, type Pt } from './profile';
import { BODY_FRAG, FLOOR_FRAG, STEEL_FRAG, VERT } from './shaders';

type GL = WebGL2RenderingContext;

export type Frame = {
  time: number;
  /** fill fraction by volume, 0..1 */
  level: number;
  /** 0 = opaque white bottle, 1 = see-through */
  xray: number;
  /** spin around the axis (rad) */
  yaw: number;
  /** lean of the whole bottle (rad): X = towards the viewer, Z = sideways */
  leanX: number;
  leanZ: number;
  /** water surface slope relative to the bottle */
  slopeX: number;
  slopeZ: number;
  ripple: number;
  bubbles: number;
};

type Geometry = { pos: number[]; nor: number[]; idx: number[] };
type Mesh = { vao: WebGLVertexArrayObject; count: number };
type Program = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

/** Revolve an outline into a mesh with smooth normals (sharp where the outline turns hard). */
function lathe(pts: Pt[], seg: number): Geometry {
  const out: Geometry = { pos: [], nor: [], idx: [] };
  const clean = pts.filter((p, i) => i === 0 || Math.hypot(p.r - pts[i - 1].r, p.y - pts[i - 1].y) > 1e-4);
  const n = clean.length;
  const segNormal = (i: number): [number, number] => {
    const dr = clean[i + 1].r - clean[i].r;
    const dy = clean[i + 1].y - clean[i].y;
    const l = Math.hypot(dr, dy);
    return [dy / l, -dr / l];
  };
  for (let i = 0; i < n - 1; i++) {
    const a = clean[i];
    const b = clean[i + 1];
    const s = segNormal(i);
    const blend = (j: number): [number, number] => {
      if (j < 0 || j >= n - 1) return s;
      const o = segNormal(j);
      if (o[0] * s[0] + o[1] * s[1] < 0.75) return s;
      const l = Math.hypot(o[0] + s[0], o[1] + s[1]);
      return [(o[0] + s[0]) / l, (o[1] + s[1]) / l];
    };
    const na = blend(i - 1);
    const nb = blend(i + 1);
    const base = out.pos.length / 3;
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * Math.PI * 2;
      const sn = Math.sin(t);
      const cs = Math.cos(t);
      out.pos.push(a.r * sn, a.y, a.r * cs, b.r * sn, b.y, b.r * cs);
      out.nor.push(na[0] * sn, na[1], na[0] * cs, nb[0] * sn, nb[1], nb[0] * cs);
      if (k < seg) {
        const q = base + k * 2;
        out.idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
      }
    }
  }
  return out;
}

/** Sweep a circle along a path in the z = 0 plane. */
function tube(path: { x: number; y: number }[], rad: number, seg: number): Geometry {
  const out: Geometry = { pos: [], nor: [], idx: [] };
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / l;
    const ny = (b.x - a.x) / l;
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      out.pos.push(p.x + nx * c * rad, p.y + ny * c * rad, s * rad);
      out.nor.push(nx * c, ny * c, s);
    }
  });
  for (let i = 0; i < path.length - 1; i++)
    for (let k = 0; k < seg; k++) {
      const q = i * (seg + 1) + k;
      const r = q + seg + 1;
      out.idx.push(q, r, q + 1, q + 1, r, r + 1);
    }
  return out;
}

/** Wire loop handle, hinged on both sides of the lid. */
function handlePath() {
  return Array.from({ length: 65 }, (_, i) => {
    const a = (-14 + (208 * i) / 64) * (Math.PI / 180);
    return { x: 2.92 * Math.cos(a), y: 18.75 + 2.86 * Math.sin(a) };
  });
}

const pin = (x0: number, x1: number): Geometry =>
  tube(
    [
      { x: x0, y: 18.66 },
      { x: (x0 + x1) / 2, y: 18.66 },
      { x: x1, y: 18.66 },
    ],
    0.22,
    14,
  );

function quad(): Geometry {
  const s = 13;
  return { pos: [-s, 0, -s, s, 0, -s, s, 0, s, -s, 0, s], nor: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], idx: [0, 2, 1, 0, 3, 2] };
}

function upload(gl: GL, g: Geometry): Mesh {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const put = (loc: number, data: number[]) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
  };
  put(0, g.pos);
  put(1, g.nor);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(g.idx), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: g.idx.length };
}

function program(gl: GL, frag: string, uniforms: string[]): Program {
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(p)}`);
  const u: Program['u'] = {};
  for (const k of ['uVP', 'uRot', 'uSpin', 'uEye', ...uniforms]) u[k] = gl.getUniformLocation(p, k);
  return { p, u };
}

/** Draws the bottle into a WebGL2 context. Per-frame math goes into preallocated arrays, so no garbage. */
export function createBottleRenderer(gl: GL) {
  const body = program(gl, BODY_FRAG, ['uTime', 'uH', 'uXray', 'uRip', 'uBub', 'uTilt']);
  const steel = program(gl, STEEL_FRAG, ['uKind']);
  const floor = program(gl, FLOOR_FRAG, ['uFill', 'uTime', 'uXray']);
  const mBody = upload(gl, lathe(BODY, 72));
  const mLid = upload(gl, lathe(LID, 72));
  const mHandle = upload(gl, tube(handlePath(), 0.15, 14));
  const mPinR = upload(gl, pin(2.3, 3.0));
  const mPinL = upload(gl, pin(-3.0, -2.3));
  const mFloor = upload(gl, quad());

  const vp = new Float32Array(16);
  const rot = new Float32Array(9);
  const spin = new Float32Array(9);
  const ident = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const camC = Math.cos(CAM.pitch);
  const camS = Math.sin(CAM.pitch);
  const eyeW = new Float32Array([0, CAM.target + camS * CAM.dist, camC * CAM.dist]);
  const eyeL = new Float32Array(3);

  let lastAspect = 0;
  function setCamera(aspect: number) {
    if (aspect === lastAspect) return;
    lastAspect = aspect;
    const f = CAM.dist / CAM.half;
    const near = 20;
    const far = 120;
    const A = (far + near) / (near - far);
    const B = (2 * far * near) / (near - far);
    const ty = -camC * CAM.target;
    const tz = -camS * CAM.target - CAM.dist;
    vp.set([f / aspect, 0, 0, 0, 0, f * camC, A * camS, -camS, 0, -f * camS, A * camC, -camC, 0, f * ty, A * tz + B, -tz]);
  }

  function bind(pr: Program, r: Float32Array, sp: Float32Array, e: Float32Array) {
    gl.useProgram(pr.p);
    gl.uniformMatrix4fv(pr.u.uVP, false, vp);
    gl.uniformMatrix3fv(pr.u.uRot, false, r);
    gl.uniformMatrix3fv(pr.u.uSpin, false, sp);
    if (pr.u.uEye) gl.uniform3f(pr.u.uEye, e[0], e[1], e[2]);
  }
  function draw(m: Mesh) {
    gl.bindVertexArray(m.vao);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
  }

  return {
    render(f: Frame, w: number, h: number) {
      gl.viewport(0, 0, w, h);
      gl.depthMask(true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      setCamera(w / h);

      // rot = Rx(leanX) · Rz(leanZ), column-major
      const cx = Math.cos(f.leanX);
      const sx = Math.sin(f.leanX);
      const cz = Math.cos(f.leanZ);
      const sz = Math.sin(f.leanZ);
      rot[0] = cz;
      rot[1] = cx * sz;
      rot[2] = sx * sz;
      rot[3] = -sz;
      rot[4] = cx * cz;
      rot[5] = sx * cz;
      rot[6] = 0;
      rot[7] = -sx;
      rot[8] = cx;
      for (let i = 0; i < 3; i++) eyeL[i] = rot[i * 3] * eyeW[0] + rot[i * 3 + 1] * eyeW[1] + rot[i * 3 + 2] * eyeW[2];
      const cy = Math.cos(f.yaw);
      const sy = Math.sin(f.yaw);
      spin[0] = cy;
      spin[2] = -sy;
      spin[4] = 1;
      spin[6] = sy;
      spin[8] = cy;

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      bind(floor, ident, ident, eyeW);
      gl.uniform1f(floor.u.uFill, Math.min(1, f.level * 1.3));
      gl.uniform1f(floor.u.uTime, f.time);
      gl.uniform1f(floor.u.uXray, f.xray);
      draw(mFloor);
      gl.depthMask(true);

      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      bind(body, rot, ident, eyeL);
      gl.uniform1f(body.u.uTime, f.time);
      gl.uniform1f(body.u.uH, f.level <= 0.001 ? 0.2 : fillHeight(f.level));
      gl.uniform1f(body.u.uXray, f.xray);
      gl.uniform1f(body.u.uRip, f.ripple);
      gl.uniform1f(body.u.uBub, f.bubbles);
      gl.uniform2f(body.u.uTilt, f.slopeX, f.slopeZ);
      draw(mBody);

      bind(steel, rot, spin, eyeL);
      gl.uniform1f(steel.u.uKind, 0);
      draw(mLid);
      gl.disable(gl.CULL_FACE);
      draw(mPinR);
      draw(mPinL);
      gl.uniform1f(steel.u.uKind, 1);
      draw(mHandle);
      gl.bindVertexArray(null);
    },
  };
}
