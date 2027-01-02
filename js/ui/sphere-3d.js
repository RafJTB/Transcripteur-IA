// MAQUETTE : sphères « réalistes 3D » (WebGL 2) : vraie géométrie, reflets d'un studio, lumière HDR et halo.
const BOX = 340, R = 112, TAU = Math.PI * 2;
function geodesic(n) {
  const g = (1 + Math.sqrt(5)) / 2, V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const pts = [], ids = new Map(), faces = [];
  const id = (p) => { const l = Math.hypot(...p), q = p.map((c) => c / l), k = q.map((c) => Math.round(c * 1e4)).join(); if (!ids.has(k)) { ids.set(k, pts.length); pts.push(q); } return ids.get(k); };
  for (const [a, b, c] of F) { const at = (i, j) => id([0, 1, 2].map((k) => (V[a][k] * (n - i - j) + V[b][k] * i + V[c][k] * j) / n)); for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { faces.push([at(i, j), at(i + 1, j), at(i, j + 1)]); if (i + j < n - 1) faces.push([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]); } }
  return { pts, faces };
}
const norm = (p) => { const l = Math.hypot(...p) || 1; return p.map((c) => c / l); }, mix = (a, b, k) => a.map((c, i) => c + (b[i] - c) * k), mul = (a, k) => a.map((c) => c * k), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Coque en plaques hexagonales : chaque plaque a un dessus, un bord biseauté et une tranche. */
function shell(n) {
  const { pts, faces } = geodesic(n), around = pts.map(() => []), P = [], N = [], C = [], K = [];
  for (const f of faces) { const c = norm(f.map((i) => pts[i]).reduce((a, b) => a.map((v, i) => v + b[i]))); f.forEach((i) => around[i].push(c)); }
  pts.forEach((c, ci) => {
    const u = norm(cross(c, Math.abs(c[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), w = cross(c, u), seed = (Math.sin(ci * 127.1) * 43758.5) % 1;
    const ring = around[ci].sort((a, b) => Math.atan2(dot(a, w), dot(a, u)) - Math.atan2(dot(b, w), dot(b, u)));
    const lay = (gap, r) => ring.map((v) => mul(norm(mix(v, c, gap)), r)), top = lay(0.135, 1), edge = lay(0.085, 0.984), low = lay(0.085, 0.87), m = ring.length;
    const put = (p, nn, k) => { P.push(...p); N.push(...nn); C.push(...c, Math.abs(seed)); K.push(k); };
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m, side = norm(mix(norm(mix(ring[i], ring[j], 0.5)), c, 1).map((v, q) => mix(ring[i], ring[j], 0.5)[q] - v)), bev = norm(mix(c, side, 0.5)), nt = (p) => norm(mix(c, norm(p), 1.35));
      const mid = mix(mul(c, 1), mix(top[i], top[j], 0.5), 0.5);
      for (const p of [mul(c, 1.0), top[i], top[j]]) put(p, nt(p), 0);
      for (const [p, nn] of [[top[i], nt(top[i])], [edge[i], bev], [edge[j], bev], [top[i], nt(top[i])], [edge[j], bev], [top[j], nt(top[j])]]) put(p, nn, 1);
      for (const p of [edge[i], low[i], low[j], edge[i], low[j], edge[j]]) put(p, side, 2);
      void mid;
    }
  });
  return { P, N, C, K, n: K.length };
}
function torus(ro, ri, a, b) { const P = [], N = []; const at = (i, j) => { const f = i / a * TAU, h = j / b * TAU, c = Math.cos(h); const sq = [Math.cos(h) * ri * 2.6, Math.sin(h) * ri]; return [[Math.cos(f) * (ro + sq[0]), sq[1], Math.sin(f) * (ro + sq[0])], norm([Math.cos(f) * c, Math.sin(h) * 2.0, Math.sin(f) * c])]; }; for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) for (const [p, q] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]]) { const [x, n] = at(p, q); P.push(...x); N.push(...n); } return { P, N, n: P.length / 3 }; }

const HEAD = `#version 300 es
precision highp float;
uniform mat3 uM; uniform float uT, uLvl, uPix, uDay, uS; uniform vec3 uCol, uHot;
const float SR = ${R}.0 / ${BOX / 2}.0;
vec4 cam(vec3 p) { float w = 1.0 - p.z * 0.235; return vec4(p.xy * SR * 0.975, -p.z * 0.25 * w, w); }
float wave(vec3 p) { return (sin(p.x * 2.3 + uT * 0.9 + sin(p.y * 1.9 - uT * 0.5)) + sin(p.y * 2.9 - uT * 0.8 + p.z * 1.3) + sin(p.z * 2.6 + uT * 0.7 + sin(p.x * 2.2 + uT * 0.4))) / 3.0; }
`;
const STUDIO = `
float soft(vec3 d, vec3 k, vec3 up, vec2 z, float s) { k = normalize(k); float t = dot(d, k); if (t <= 0.02) return 0.0; vec3 r = normalize(cross(up, k)), u = cross(k, r); vec2 q = abs(vec2(dot(d, r), dot(d, u)) / t); return smoothstep(z.x + s, z.x - s, q.x) * smoothstep(z.y + s, z.y - s, q.y); }
vec3 env(vec3 d, float ro) {
  float s = 0.03 + ro * 0.75;
  vec3 c = mix(vec3(0.006, 0.008, 0.022), vec3(0.05, 0.065, 0.12), smoothstep(-0.5, 1.0, d.y));
  if (uS < 0.9) { // (métal noir : un décor sombre, rayé de fins tubes de lumière)
    c *= 0.5; float a = atan(d.x, d.z);
    c += mix(uCol, vec3(1.0), 0.55) * 1.9 * smoothstep(0.045, 0.0, abs(d.y - 0.30)) * smoothstep(1.9, 0.9, abs(a - 0.35));
    c += uCol * 2.4 * smoothstep(0.06, 0.0, abs(d.y + 0.34)) * smoothstep(2.4, 1.0, abs(a + 0.2));
    c += uCol * 1.2 * smoothstep(0.035, 0.0, abs(d.y + 0.62)) + vec3(0.8, 0.9, 1.0) * 0.9 * smoothstep(0.03, 0.0, abs(d.y - 0.62));
    c += uCol * 0.10 * smoothstep(0.3, -0.9, d.y);
    c += vec3(1.0) * 4.5 * soft(d, vec3(-0.62, 0.72, 0.62), vec3(0, 1, 0), vec2(0.34, 0.16), 0.05) + mix(uCol, vec3(1.0), 0.3) * 4.0 * soft(d, vec3(1.0, 0.1, -0.35), vec3(0, 1, 0), vec2(0.10, 1.4), 0.04) + uCol * 3.0 * soft(d, vec3(-1.0, -0.2, -0.45), vec3(0, 1, 0), vec2(0.10, 1.2), 0.05);
    return c * mix(1.0, 1.15, uDay);
  }
  c += uCol * 0.20 * smoothstep(0.55 + s, 0.0, abs(d.y + 0.18)) * (0.6 + 0.4 * d.x);           // horizon teinté
  c += vec3(1.0, 0.98, 0.95) * 5.5 * soft(d, vec3(-0.62, 0.78, 0.55), vec3(0, 1, 0), vec2(0.62, 0.30), s);  // grande boîte à lumière
  c += vec3(0.85, 0.93, 1.0) * 1.9 * soft(d, vec3(0.25, 1.0, -0.15), vec3(0, 0, 1), vec2(0.9, 0.12), s);    // tube au-dessus
  c += mix(uCol, vec3(1.0), 0.25) * 4.2 * soft(d, vec3(1.0, 0.05, -0.22), vec3(0, 1, 0), vec2(0.13, 1.3), s); // contre-jour à droite
  c += uCol * 2.6 * soft(d, vec3(-1.0, -0.15, -0.35), vec3(0, 1, 0), vec2(0.10, 1.0), s);                // liseré à gauche
  c += uCol * 0.55 * soft(d, vec3(0.1, -1.0, 0.35), vec3(0, 0, 1), vec2(1.1, 0.45), s + 0.45);             // rebond du sol
  return c * mix(1.0, 1.25, uDay);
}
vec3 eye(vec3 p) { return normalize(vec3(0.0, 0.0, 4.255) - p); }
`;
const SHELL_V = HEAD + `in vec3 p; in vec3 n; in vec4 c; in float k; out vec3 vP, vN, vL; out float vK, vD, vS, vH;
float lift(vec3 q) { float w = wave(q * 1.25); return 0.010 + 0.055 * smoothstep(0.25, 0.95, w) + uLvl * (0.02 + 0.17 * smoothstep(-0.1, 0.9, wave(q * 2.1 + 3.0))); }
void main() { float h = lift(c.xyz); vec3 q = p + c.xyz * h; vP = uM * q; vN = uM * n; vL = p; vK = k; vD = length(p); vS = c.w; vH = h; gl_Position = cam(vP); }`;
const SHELL_F = HEAD + STUDIO + `in vec3 vP, vN, vL; in float vK, vD, vS, vH; out vec4 o;
float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
void main() {
  vec3 V = eye(vP), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
  float ro = vK > 1.5 ? 0.5 : mix(0.10, 0.30, vS), nv = clamp(dot(N, V), 0.0, 1.0);
  vec3 f0 = mix(vec3(0.13, 0.15, 0.20), vec3(0.34, 0.38, 0.46), vS * vS); if (vK > 0.5 && vK < 1.5) { f0 = vec3(0.50, 0.56, 0.64); ro = 0.20; }
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0), c = env(reflect(-V, N), ro) * F;
  c += vec3(0.018, 0.022, 0.035) * (0.4 + 0.6 * max(0.0, dot(N, normalize(vec3(-0.5, 0.8, 0.5)))));
  float deep = clamp((1.0 - vD) / 0.13, 0.0, 1.0), on = 1.0 + 1.6 * uLvl + 9.0 * max(0.0, vH - 0.02);
  if (vK > 1.5) c = c * 0.25 + mix(uCol, uHot, deep * 0.55) * (0.12 + 4.2 * deep) * on;   // la tranche, éclairée par le cœur
  else if (vK > 0.5) c += uCol * 0.16 * on;
  o = vec4(min(c, vec3(5.0)), 1.0);
}`;
const CORE_V = HEAD + `in vec3 p; out vec3 vP, vL; void main() { vL = p; vP = uM * p * 0.865; gl_Position = cam(vP); }`;
const CORE_F = HEAD + `in vec3 vP, vL; out vec4 o; void main() { float w = wave(vL * 2.4) * 0.5 + 0.5, e = 0.55 + 0.45 * vP.z; o = vec4(mix(uCol, uHot, 0.25 + 0.6 * w * e) * (2.0 + 2.2 * w + 3.5 * uLvl), 1.0); }`;
const RING_V = HEAD + `in vec3 p; in vec3 n; uniform mat3 uR; out vec3 vP, vN; out float vA; void main() { vA = atan(p.z, p.x); vP = uR * p; vN = uR * n; gl_Position = cam(vP); }`;
const RING_F = HEAD + STUDIO + `in vec3 vP, vN; in float vA; uniform float uHead; out vec4 o;
void main() { vec3 V = eye(vP), N = normalize(vN); if (dot(N, V) < 0.0) N = -N; vec3 f0 = vec3(0.62, 0.67, 0.75), F = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0); vec3 c = env(reflect(-V, N), 0.14) * F; float t = mod(uHead - vA, 6.28318); c += mix(uCol, uHot, exp(-t * 6.0)) * 7.0 * exp(-t * 2.6) * (1.0 + uLvl); o = vec4(c, 1.0); }`;
const METAL_V = HEAD + `in vec3 p; uniform vec4 uB; out vec3 vP, vN; out float vF;
float f(vec3 q) { float a = 0.050 + 0.07 * uLvl, w = wave(q * 1.3); float s = wave(q * 3.4 + 5.0 + w); return 1.0 + a * w + (0.034 + 0.085 * uLvl) * s + uLvl * 0.16 * pow(max(0.0, wave(q * 4.3 - 2.0)), 3.0); }
void main() { vec3 q = p; if (uB.w < 0.99) { vP = uM * q * uB.w * (1.0 + 0.06 * sin(uT * 2.0 + q.y * 3.0)) + uB.xyz; vN = uM * q; vF = 0.0; }
  else { float e = 0.012; vec3 t = normalize(cross(q, abs(q.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))), b = cross(q, t), A = q * f(q), B = normalize(q + t * e), C = normalize(q + b * e); B *= f(B); C *= f(C); vec3 n = normalize(cross(B - A, C - A)); if (dot(n, q) < 0.0) n = -n; vP = uM * A * 0.95; vN = uM * n; vF = f(q) - 1.0; }
  gl_Position = cam(vP); }`;
const METAL_F = HEAD + STUDIO + `in vec3 vP, vN; in float vF; out vec4 o;
void main() { vec3 V = eye(vP), N = normalize(vN); float nv = clamp(dot(N, V), 0.0, 1.0); vec3 r = reflect(-V, N);
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (nv * 0.85 + vF * 1.6 + vec3(0.0, 0.10, 0.22))); vec3 f0 = vec3(0.80, 0.84, 0.90) * mix(vec3(1.0), 0.72 + 0.5 * film, 0.45);
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0), c = env(r, 0.03) * F; float ao = smoothstep(-0.16, 0.05, vF); c *= mix(0.45, 1.0, ao); c += uCol * uLvl * 0.5 * (1.0 - ao); o = vec4(min(c, vec3(5.0)), 1.0); }`;
const QUAD_V = HEAD + `in vec2 c; out vec2 u; void main() { u = c; gl_Position = vec4(c, 0.999, 1.0); }`;
const HALO_F = HEAD + `in vec2 u; out vec4 o; void main() { float r = length(u) / SR, e = smoothstep(1.0, 0.72, length(u)); o = vec4(uCol * uS * (0.055 + 0.16 * uLvl) * exp(-pow(max(0.0, r - 0.9) * 3.6, 1.2)) * e, 0.0); }`;
const STAR_F = HEAD + `in vec2 u; out vec4 o;
float h(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float ns(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(mix(h(i), h(i + vec3(1, 0, 0)), f.x), mix(h(i + vec3(0, 1, 0)), h(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(h(i + vec3(0, 0, 1)), h(i + vec3(1, 0, 1)), f.x), mix(h(i + vec3(0, 1, 1)), h(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float fb(vec3 p) { float a = 0.0, s = 0.5; for (int i = 0; i < 6; i++) { a += s * ns(p); p = p * 2.07 + vec3(1.7, 9.2, 3.1); s *= 0.52; } return a; }
float rd(vec3 p) { float a = 0.0, s = 0.55; for (int i = 0; i < 5; i++) { float n = 1.0 - abs(ns(p) * 2.0 - 1.0); a += s * n * n; p = p * 2.13 + 4.7; s *= 0.5; } return a; }
void main() {
  float r = length(u) / SR / (0.94 + 0.03 * uLvl), edge = smoothstep(1.0, 0.75, length(u)); vec3 c = vec3(0.0); float a = smoothstep(1.0 + uPix * 1.3, 1.0 - uPix * 1.3, r);
  if (r < 1.02) { float z = sqrt(max(0.0, 1.0 - r * r)); vec3 n = vec3(u / SR / 0.94, z), q = transpose(uM) * n;
    vec3 w = vec3(fb(q * 2.2 + uT * 0.10), fb(q * 2.2 + 7.3 - uT * 0.08), fb(q * 2.2 + 15.1 + uT * 0.06)) - 0.5; float m = fb(q * 3.0 + w * 2.4 + uT * 0.05), g = rd(q * 5.5 + w * 2.0 - uT * 0.12), sp = smoothstep(0.62, 0.36, m);
    float T = 0.14 + 0.72 * smoothstep(0.34, 0.76, m) + 1.05 * pow(g, 3.0) * (0.4 + m) + uLvl * (0.25 + 0.9 * g); T *= mix(1.0, 0.30, sp * 0.9);
    vec3 deepc = uCol * uCol * uCol; vec3 k = deepc * 0.16 * T + mix(deepc, uCol, 0.35) * 1.05 * T * T + uCol * 0.55 * pow(T, 3.0) + uHot * 0.42 * pow(T, 6.0); k *= 0.55 + 0.6 * z; k += mix(uCol, uHot, 0.35) * pow(1.0 - z, 3.2) * (0.95 + uLvl); c = min(k, vec3(6.0)) * a; }
  float an = atan(u.y, u.x); vec3 d = vec3(cos(an), sin(an), 0.0); float k = max(0.0, r - 1.0), fl = fb(vec3(d.xy * 3.2, k * 3.0 - uT * 0.35)) , st = pow(rd(vec3(d.xy * 5.0 + 3.0, k * 1.4 - uT * 0.25)), 1.6);
  float cor = exp(-k * (7.5 - 2.5 * uLvl)) * (0.35 + 1.5 * fl * st) + 0.45 * exp(-k * 22.0); c += (1.0 - a) * mix(uCol, uHot, 0.35 * exp(-k * 14.0)) * cor * (0.50 + 0.9 * uLvl) * edge; o = vec4(c, a); }`;
const POST_V = `#version 300 es
in vec2 c; out vec2 v; void main() { v = c * 0.5 + 0.5; gl_Position = vec4(c, 0.0, 1.0); }`;
const DOWN_F = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D a; uniform float uTh; out vec4 o; void main() { vec2 s = 1.0 / vec2(textureSize(a, 0)); vec3 c = vec3(0.0); for (int i = -1; i <= 1; i += 2) for (int j = -1; j <= 1; j += 2) { vec3 q = texture(a, v + vec2(i, j) * s).rgb; if (uTh > 0.0) q /= max(0.08, 1.0 - max(q.r, max(q.g, q.b))); c += q; } c *= 0.25; float l = max(c.r, max(c.g, c.b)); o = vec4(c * max(0.0, l - uTh) / max(l, 1e-3), 1.0); }`;
const BLUR_F = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D a; uniform vec2 d; out vec4 o; void main() { vec2 s = d / vec2(textureSize(a, 0)); vec3 c = texture(a, v).rgb * 0.1964; c += (texture(a, v + s * 1.411).rgb + texture(a, v - s * 1.411).rgb) * 0.2969; c += (texture(a, v + s * 3.294).rgb + texture(a, v - s * 3.294).rgb) * 0.0945; c += (texture(a, v + s * 5.176).rgb + texture(a, v - s * 5.176).rgb) * 0.0104; o = vec4(c, 1.0); }`;
const OUT_F = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D a, b1, b2, b3; uniform float uDay, uBl; out vec4 o;
vec3 aces(vec3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() { vec4 s = texture(a, v); s.rgb /= max(0.08, 1.0 - max(s.r, max(s.g, s.b))); float e = smoothstep(1.0, 0.7, length(v * 2.0 - 1.0)); vec3 gl = (texture(b1, v).rgb * 0.34 + texture(b2, v).rgb * 0.30 + texture(b3, v).rgb * 0.36) * uBl * mix(e, 1.0, s.a);
  vec3 c = aces((s.rgb + gl) * 0.95); c = pow(c, vec3(1.0 / 2.2)); c += (hash(gl_FragCoord.xy) - 0.5) / 255.0; float m = max(c.r, max(c.g, c.b)); float al = max(s.a, mix(m * 0.6, m, uDay) * step(0.012, m)); o = vec4(min(c, vec3(1.0)) * step(0.0001, al), al); }`;

export function sphere3D(canvas, style) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const hdr = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  const prog = (vs, fs) => { if (fs.startsWith(HEAD)) fs = fs.replace('void main()', 'void main0()') + '\nvoid main() { main0(); o.rgb /= 1.0 + max(o.r, max(o.g, o.b)); }'; const p = gl.createProgram(); for (const [k, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(k); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
  const vao = (pr, attrs) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); for (const [n, size, data] of attrs) { const l = gl.getAttribLocation(pr.p, n); if (l < 0) continue; gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); } gl.bindVertexArray(null); return v; };
  const full = ['c', 2, [-1, -1, 1, -1, -1, 1, 1, 1]], ball = (n) => { const g = geodesic(n); return g.faces.flatMap((f) => f.flatMap((i) => g.pts[i])); };
  const halo = prog(QUAD_V, style === 2 ? STAR_F : HALO_F), vHalo = vao(halo, [full]);
  const down = prog(POST_V, DOWN_F), blur = prog(POST_V, BLUR_F), out = prog(POST_V, OUT_F), vPost = vao(down, [full]), vBlur = vao(blur, [full]), vOut = vao(out, [full]);
  let parts = {};
  if (style === 0) { const s = shell(5), b = ball(10), t = torus(1, 0.011, 200, 14), sh = prog(SHELL_V, SHELL_F), co = prog(CORE_V, CORE_F), ri = prog(RING_V, RING_F); parts = { sh, co, ri, vs: vao(sh, [['p', 3, s.P], ['n', 3, s.N], ['c', 4, s.C], ['k', 1, s.K]]), ns: s.n, vc: vao(co, [['p', 3, b]]), nc: b.length / 3, vr: vao(ri, [['p', 3, t.P], ['n', 3, t.N]]), nr: t.n }; }
  if (style === 1) { const b = ball(56), d = ball(10), me = prog(METAL_V, METAL_F); parts = { me, vb: vao(me, [['p', 3, b]]), nb: b.length / 3, vd: vao(me, [['p', 3, d]]), nd: d.length / 3 }; }
  let size = 0, ms, tex, fb, lv = [];
  const target = (w) => { const t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, w, w, 0, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f, w }; };
  const resize = (px) => { size = px; ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms); for (const [fmt, at] of [[hdr ? gl.RGBA16F : gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT16, gl.DEPTH_ATTACHMENT]]) { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, fmt, px, px); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r); } const s = target(px); tex = s.t; fb = s.f; lv = [4, 8, 16].map((k) => [target(Math.ceil(px / k)), target(Math.ceil(px / k))]); };
  const lin = (c) => c.map((v) => Math.pow(v, 2.2)), rot = (x, y, z) => { const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]; return [c * e, a * f + b * d * e, b * f - a * d * e, -c * f, a * e - b * d * f, b * e + a * d * f, d, -b * c, a * c]; };
  return ({ px, t, lvl, col, day }) => {
    if (px !== size) resize(px);
    const M = rot(0.38 + Math.sin(t * 0.3) * 0.10, t * (style === 1 ? 0.12 : 0.22), 0.12), c = lin(col), mx = Math.max(...c), C = c.map((v) => v / mx), hot = C.map((v) => 0.55 + 0.45 * v);
    const use = (pr, m = M) => { gl.useProgram(pr.p); const u = pr.u, f = (k, v) => u[k] && gl.uniform1f(u[k], v); u.uM && gl.uniformMatrix3fv(u.uM, false, m); f('uT', t); f('uLvl', lvl); f('uPix', 2 / px); f('uDay', day ? 1 : 0); f('uS', style === 1 ? 0.55 : 1.0); u.uCol && gl.uniform3fv(u.uCol, C); u.uHot && gl.uniform3fv(u.uHot, hot); return u; };
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms); gl.viewport(0, 0, px, px); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST); use(halo); gl.bindVertexArray(vHalo); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.enable(gl.DEPTH_TEST);
    if (style === 0) {
      use(parts.co); gl.bindVertexArray(parts.vc); gl.drawArrays(gl.TRIANGLES, 0, parts.nc);
      use(parts.sh); gl.bindVertexArray(parts.vs); gl.drawArrays(gl.TRIANGLES, 0, parts.ns);
      const u = use(parts.ri); gl.bindVertexArray(parts.vr);
      [[1.30, 1.22 + 0.10 * Math.sin(t * 0.4), 0.42, 0.9], [1.38, 1.30 + 0.08 * Math.sin(t * 0.33 + 2), -0.52, -0.7]].forEach(([s, x, z, sp]) => { const m = rot(x - Math.PI / 2 + 0.62, 0, z).map((v) => v * s); gl.uniformMatrix3fv(u.uR, false, m); gl.uniform1f(u.uHead, ((t * sp) % TAU + TAU) % TAU); gl.drawArrays(gl.TRIANGLES, 0, parts.nr); });
    }
    if (style === 1) { const u = use(parts.me); gl.uniform4f(u.uB, 0, 0, 0, 1); gl.bindVertexArray(parts.vb); gl.drawArrays(gl.TRIANGLES, 0, parts.nb); gl.bindVertexArray(parts.vd); [[1.36, 0.5, 0.35, 0.075, 0], [1.30, -0.42, -0.45, 0.05, 2.1], [1.42, 0.38, 0.9, 0.035, 4.0]].forEach(([r, s, tl, w, f]) => { const a = t * s + f, x = Math.cos(a) * r, z = Math.sin(a) * r; gl.uniform4f(u.uB, x * Math.cos(tl), x * Math.sin(tl) * 0.6 + z * 0.16, z, w * (1 + lvl * 0.4)); gl.drawArrays(gl.TRIANGLES, 0, parts.nd); }); }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb); gl.blitFramebuffer(0, 0, px, px, 0, 0, px, px, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST); let src = tex;
    lv.forEach(([A, B], i) => { gl.viewport(0, 0, A.w, A.w); gl.useProgram(down.p); gl.uniform1f(down.u.uTh, i ? 0 : 0.85); gl.bindVertexArray(vPost); gl.bindFramebuffer(gl.FRAMEBUFFER, A.f); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.useProgram(blur.p); gl.bindVertexArray(vBlur); for (let k = 0; k < 2; k++) for (const [from, to, dx, dy] of [[A, B, 1, 0], [B, A, 0, 1]]) { gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.uniform2f(blur.u.d, dx, dy); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } src = A.t; });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, px, px); gl.useProgram(out.p); gl.bindVertexArray(vOut); [tex, lv[0][0].t, lv[1][0].t, lv[2][0].t].forEach((x, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x); gl.uniform1i(out.u[['a', 'b1', 'b2', 'b3'][i]], i); }); gl.uniform1f(out.u.uDay, day ? 1 : 0); gl.uniform1f(out.u.uBl, [0.62, 0.30, 0.42][style]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.activeTexture(gl.TEXTURE0);
  };
}
