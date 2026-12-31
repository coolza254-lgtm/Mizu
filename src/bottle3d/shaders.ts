const COMMON = `#version 300 es
precision highp float;
precision highp int;
`;

export const VERT = `${COMMON}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
uniform mat4 uVP;
uniform mat3 uRot;   // object -> world rotation
uniform mat3 uSpin;  // spin around the bottle axis (lid/handle only)
out vec3 vL;
out vec3 vN;
void main(){
  vL = uSpin * aPos;
  vN = uSpin * aNor;
  gl_Position = uVP * vec4(uRot * vL, 1.0);
}`;

/** Photo-studio lighting: big soft boxes left and right, overhead light, cool rim. */
const STUDIO = `
float strip(float az, float c, float w, float soft){ float d = abs(atan(sin(az-c), cos(az-c))); return 1.0 - smoothstep(w, w+soft, d); }
vec3 studio(vec3 d, float blur){
  float az = atan(d.x, d.z);
  float el = d.y;
  vec3 c = mix(vec3(.045,.06,.085), vec3(.20,.25,.32), smoothstep(-.6,1.,el));
  float tall = smoothstep(-.75-blur,-.1,el) * (1.0 - smoothstep(.65,.95+blur,el));
  c += vec3(1.05,1.03,1.0) * 1.25 * strip(az,-1.0,.22,.16+blur) * tall;
  c += vec3(.72,.86,1.0) * .85 * strip(az, 1.25,.12,.14+blur) * tall;
  c += vec3(.35,.62,1.0) * .9 * strip(az, 2.5,.35,.4+blur) * tall;
  c += vec3(.9,.95,1.0) * .75 * smoothstep(.72-blur,.95,el);
  return c;
}
float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
`;

const OUT = `
vec3 tone(vec3 c){ c = max(c, 0.0); return pow(c*(1.0+c*.12)/(1.0+c*.32), vec3(1.0/1.12)); }
`;

/** White satin body with an x-ray window; the water is traced analytically inside. */
export const BODY_FRAG = `${COMMON}
in vec3 vL; in vec3 vN;
uniform mat3 uRot;
uniform vec3 uEye;    // camera in bottle space
uniform float uTime, uH, uXray, uRip, uBub;
uniform vec2 uTilt;   // water surface slope (dx, dz)
out vec4 o;
${STUDIO}${OUT}
const float FLOOR_Y = .5;
float innerR(float y){
  float f = clamp(1.0 - (y - FLOOR_Y)/.7, 0.0, 1.0);
  return 3.3 - .65*smoothstep(13.0,15.3,y) - .7*(1.0 - sqrt(max(0.0, 1.0 - f*f)));
}
// ray / inner wall: entry and exit distance
vec2 wall(vec3 p, vec3 d, float r){
  float a = dot(d.xz,d.xz), b = dot(p.xz,d.xz), c = dot(p.xz,p.xz) - r*r;
  float h = b*b - a*c;
  if (h < 0.0) return vec2(1e3,-1.0);
  h = sqrt(h);
  return vec2(-b-h, -b+h)/a;
}
float ripple(vec2 p){
  float t = uTime;
  return uRip*( sin(p.x*1.5+t*2.3)*.06 + sin(p.y*1.9-t*1.8+p.x*.7)*.05 + sin((p.x+p.y)*2.7+t*3.1)*.025 )
       + sin(p.x*1.1-t*1.2)*.018 + sin(p.y*1.6+t*1.5)*.014;
}
float surfY(vec2 p){ return uH + dot(uTilt,p) + ripple(p); }
vec3 surfN(vec2 p){
  float e = .05; float c = surfY(p);
  return normalize(vec3(-(surfY(p+vec2(e,0))-c)/e, 1.0, -(surfY(p+vec2(0,e))-c)/e));
}
float caustic(vec2 p){
  float t = uTime*.6;
  float a = sin(p.x*1.7+t+sin(p.y*1.3-t*.8)*1.5);
  float b = sin(p.y*1.5-t*1.1+sin(p.x*1.9+t*.6)*1.7);
  float c = sin((p.x+p.y)*1.2+t*.7+a*.8);
  float v = 1.0-abs(a+b+c)/3.0;
  return v*v*v*v;
}
// brushed steel of the inner tank, lit from the opening
vec3 tank(vec3 q, vec3 d){
  vec3 n = normalize(vec3(-q.x, .0, -q.z));
  vec3 r = reflect(d, n);
  vec3 c = studio(normalize(uRot*vec3(r.x, r.y*.35, r.z)), .35)*.55;
  float az = atan(q.x,q.z);
  c *= .94 + .06*sin(q.y*38.0)*sin(q.y*11.0+az*2.0);
  c *= mix(.6, 1.3, smoothstep(0.0, 15.0, q.y));
  return c + vec3(.075,.095,.125);
}
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vL);
  vec3 d = -V;
  float ndv = dot(N,V);
  vec3 Nw = uRot*N, Vw = uRot*V;
  float y = vL.y;

  // ---- satin white coat ----
  vec3 key = normalize(vec3(-.62,.55,.75));
  vec3 rim = normalize(vec3(.95,.15,-.15));
  float dif = max(0.0, dot(Nw,key)*.72+.28);
  float ao = mix(.62,1.0,smoothstep(-.2,3.0,y)) * (1.0-.35*exp(-pow((y-15.3)*3.2,2.0)));
  vec3 coat = vec3(1.0,1.0,1.005) * (.46 + .86*dif) * ao;
  coat += vec3(.55,.72,1.0) * pow(max(0.0,dot(Nw,rim)),2.0)*.22;
  vec3 R = reflect(-Vw,Nw);
  float fre = pow(1.0-clamp(ndv,0.0,1.0),4.0);
  coat += studio(R,.4)*(.10+.22*fre);

  // ---- x-ray window ----
  float win = smoothstep(.45,.58,ndv) * smoothstep(.72,1.15,y) * (1.0-smoothstep(13.5,14.3,y)) * uXray;
  vec3 col = coat;
  if (win > .003) {
    vec2 w0 = wall(vL,d,innerR(y));
    float tIn = w0.x, tOut = w0.y;
    vec3 inside = vec3(.05,.07,.10);
    if (tOut > 0.0) {
      for(int i=0;i<2;i++){
        vec2 w = wall(vL,d,innerR(clamp(vL.y+d.y*tOut,FLOOR_Y,15.6)));
        if(w.y>0.0) tOut = w.y;
      }
      tIn = max(tIn,0.0);
      vec3 a = vL + d*tIn;
      float sa = a.y - surfY(a.xz);
      vec3 rd = d;
      float wet = 1.0 - smoothstep(-.02,.03,sa);
      if (sa < 0.0) {
        // bend the ray entering water so the back of the tank shifts like real water
        vec3 wn = normalize(vec3(a.x,0.0,a.z));
        rd = normalize(d - wn*.22*(1.0-abs(dot(wn,d))) + vec3(sin(a.y*2.2+uTime*1.3),0.0,cos(a.y*1.7+uTime))*.012);
        vec2 w = wall(a,rd,innerR(clamp(a.y,FLOOR_Y,15.6)));
        tOut = max(w.y,.02);
      } else { tOut = max(tOut-tIn,.02); }
      vec3 q = a + rd*tOut;
      float onFloor = 0.0;
      if (rd.y < -.001) {
        float tf = (FLOOR_Y-a.y)/rd.y;
        if (tf>0.0 && tf<tOut){ tOut=tf; q=a+rd*tf; onFloor=1.0; }
      }
      float sb = q.y - surfY(q.xz);

      vec3 back = mix(tank(q, rd), vec3(.20,.26,.32), onFloor*.95);
      float L = 0.0, through = 1.0;
      vec3 p0 = a, add = vec3(0.0);
      if (sa < 0.0) {
        L = tOut;
        if (sb > 0.0) L *= clamp(sa/(sa-sb),0.0,1.0);
      } else if (sb < 0.0) {
        // looking down onto the surface
        float ts = tOut*clamp(sa/(sa-sb),0.0,1.0);
        vec3 s = a + rd*ts;
        L = max(0.0,tOut-ts); p0 = s;
        vec3 sn = surfN(s.xz);
        float f = .04 + .96*pow(1.0-clamp(dot(sn,-rd),0.0,1.0),5.0);
        vec3 rf = reflect(rd,sn);
        add = studio(normalize(uRot*rf),.18)*f*1.1;
        add += vec3(.55,.85,1.0)*pow(max(0.0,dot(normalize(uRot*sn),normalize(vec3(-.2,.9,-.35)))),60.0)*.35;
        add += vec3(.25,.62,.95)*.22*(1.0-smoothstep(.5,3.3,length(s.xz)));
        add += vec3(.6,.9,1.0)*.55*(1.0-smoothstep(0.0,.14,abs(innerR(s.y)-length(s.xz))));
        through = 1.0-f;
      }
      if (L > 0.0) {
        float depth = clamp((uH - q.y)/14.0,0.0,1.0);
        vec3 tr = exp(-L*vec3(.27,.065,.022));
        float ca = onFloor > .5 ? caustic(q.xz*1.3) : caustic(vec2(atan(q.x,q.z)*3.0, q.y*.8));
        vec3 lit = back*1.5 + vec3(.30,.75,1.0)*ca*.30*mix(1.0,.35,depth);
        vec3 glow = mix(vec3(.10,.62,1.0), vec3(.015,.17,.62), smoothstep(0.0,1.0,depth*1.1+.05));
        float scat = 1.0-exp(-L*.16);
        vec3 wc = lit*tr*through + glow*scat*.80;
        float sh = exp(-pow((a.x+1.15+sin(uTime*.4)*.15)*.75+a.y*.02,2.0));
        wc += vec3(.35,.75,1.0)*sh*.16*scat*(1.0-depth*.6);
        for(int i=0;i<12;i++){
          float fi=float(i);
          if (hash(fi+9.7) > .34+uBub) continue;
          float ph=fract(uTime*(.10+.10*hash(fi+3.1))+hash(fi));
          float an=hash(fi+5.0)*6.283+uTime*.25;
          float rr=sqrt(hash(fi+1.7))*2.5;
          vec3 bc=vec3(cos(an)*rr+sin(uTime*2.0+fi*2.0)*.12, mix(FLOOR_Y+.2,uH-.05,ph), sin(an)*rr);
          float br=(.07+.13*hash(fi+2.2))*mix(.6,1.0,ph);
          vec3 pb=bc-p0; float tb=dot(pb,rd);
          if(tb<0.0||tb>L) continue;
          vec3 cp=pb-rd*tb; float dd=length(cp)/br;
          if(dd<1.0){
            float e=smoothstep(.45,.95,dd)*(1.0-smoothstep(.93,1.0,dd));
            vec2 hp=cp.xy/br+vec2(-.4,.4);
            wc += vec3(.6,.9,1.0)*(e*.5+exp(-dot(hp,hp)*9.0)*.9)*exp(-tb*.16);
          }
        }
        back = wc + add;
      }
      inside = back;
      // crisp waterline against the front wall
      float lw = max(.05, fwidth(sa)*1.2);
      inside += vec3(.75,.95,1.0)*.75*exp(-pow(sa/lw,2.0));
      inside += vec3(.2,.6,1.0)*.18*exp(-abs(sa)*2.2)*wet;
    }
    // inner wall edge: thick-glass look
    float edge = smoothstep(.40,.52,ndv)*(1.0-smoothstep(.52,.76,ndv));
    inside = mix(inside, inside*.55+vec3(.05,.10,.16), edge*.6);
    // glossy shell over the window
    inside += studio(R,.06)*(.055+.5*fre);
    float gl = strip(atan(R.x,R.z),-1.0,.16,.10)*smoothstep(.8,2.4,y)*(1.0-smoothstep(12.0,13.6,y));
    inside += vec3(gl*.20);
    inside = mix(inside, coat, .05);
    col = mix(coat, inside, win);
  }
  float al = smoothstep(0.0,1.0,clamp(ndv/max(fwidth(ndv)*1.2,1e-3),0.0,1.0));
  o = vec4(tone(col)*al, al);
}`;

/** Brushed stainless steel: lid (uKind 0) and handle wire (uKind 1). */
export const STEEL_FRAG = `${COMMON}
in vec3 vL; in vec3 vN;
uniform mat3 uRot;
uniform mat3 uSpin;
uniform vec3 uEye;
uniform float uKind;
out vec4 o;
${STUDIO}${OUT}
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vL);
  float ndv = dot(N,V);
  vec3 ob = transpose(uSpin)*vL;   // object-fixed, so brushing turns with the lid
  vec3 Nw = uRot*N, Vw = uRot*V;
  vec3 R = reflect(-Vw,Nw);
  vec3 base = vec3(.80,.785,.765);
  vec3 c;
  if (uKind < .5) {
    float lines = hash(floor(ob.y*85.0))*.6 + hash(floor(ob.y*210.0))*.4;
    float top = smoothstep(.6,.95,N.y);
    float az = atan(ob.x,ob.z);
    float sheen = pow(abs(cos(atan(vL.x,vL.z)-.8)),10.0);
    vec3 side = studio(normalize(vec3(R.x,R.y*.35,R.z)),.10)*1.15;
    side += vec3(1.0,.98,.95)*.16*(1.0-abs(Nw.x));
    c = base*mix(side, vec3(.34,.37,.41)+sheen*.75, top);
    c *= .90 + .16*lines + .035*sin(az*3.0);
    c *= 1.0 - .75*exp(-pow((vL.y-15.83)*9.0,2.0));
    c *= 1.0 - .45*exp(-pow((vL.y-18.27)*14.0,2.0))*(1.0-top);
  } else {
    c = base*(studio(R,.02)*1.35 + .10);
    c *= mix(.6,1.0,smoothstep(18.2,19.4,vL.y));
  }
  float fre = pow(1.0-clamp(ndv,0.0,1.0),5.0);
  c += vec3(.5,.7,1.0)*fre*.25;
  float al = smoothstep(0.0,1.0,clamp(ndv/max(fwidth(ndv)*1.2,1e-3),0.0,1.0));
  o = vec4(tone(c)*al, al);
}`;

/** Ground: contact shadow, blue light thrown by the water, faint mirror of the bottle. */
export const FLOOR_FRAG = `${COMMON}
in vec3 vL; in vec3 vN;
uniform float uFill, uTime, uXray;
out vec4 o;
void main(){
  vec2 p = vL.xz; float r = length(p);
  float contact = exp(-pow(max(0.0,r-3.0)/1.05,1.3));
  float mir = (1.0-smoothstep(2.9,3.75,abs(p.x)))*smoothstep(0.5,3.0,p.y)*exp(-(p.y-3.0)*.20);
  float pool = exp(-pow(r/5.6,2.0));
  float c = .5+.5*sin(p.x*2.1+sin(p.y*1.7+uTime*.9)*1.6+uTime*.5)*sin(p.y*2.3+sin(p.x*1.9-uTime*.7)*1.4);
  vec3 glow = vec3(.08,.50,1.0)*pool*(.30+.35*c*c)*uFill*uXray + vec3(.30,.42,.60)*pool*.16;
  glow += vec3(.75,.85,1.0)*mir*.16 + vec3(.1,.5,1.0)*mir*.22*uFill*uXray;
  float edge = 1.0-smoothstep(4.0,9.5,r);
  glow *= (1.0-contact*.75)*edge;
  float a = clamp(contact*.85*edge + max(glow.r,max(glow.g,glow.b))*.35, 0.0, 1.0);
  o = vec4(glow, a);
}`;
