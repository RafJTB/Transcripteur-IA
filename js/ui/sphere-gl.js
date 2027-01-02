// MAQUETTE : rendu de la sphère par la puce graphique (WebGL 2), trois styles à comparer.
const BOX = 340, R = 116;

/** Maillage régulier : un icosaèdre dont chaque face est découpée en n² triangles, gonflé en boule. */
function geodesic(n) {
  const g = (1 + Math.sqrt(5)) / 2, V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const pts = [], ids = new Map(), edges = new Map();
  const id = (p) => {
    const l = Math.hypot(...p), q = p.map((c) => c / l), k = q.map((c) => Math.round(c * 1e4)).join();
    if (!ids.has(k)) { ids.set(k, pts.length); pts.push(q); }
    return ids.get(k);
  };
  for (const [a, b, c] of F) {
    const at = (i, j) => id([0, 1, 2].map((k) => (V[a][k] * (n - i - j) + V[b][k] * i + V[c][k] * j) / n));
    const link = (p, q) => edges.set(Math.min(p, q) + ':' + Math.max(p, q), [p, q]);
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { const p = at(i, j), q = at(i + 1, j), r = at(i, j + 1); link(p, q); link(q, r); link(r, p); }
  }
  return { pts, edges: [...edges.values()] };
}
const fib = (n) => Array.from({ length: n }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / n, q = Math.sqrt(1 - y * y), f = i * Math.PI * (3 - Math.sqrt(5)); return [Math.cos(f) * q, y, Math.sin(f) * q]; });

const HEAD = `#version 300 es
precision highp float;
uniform mat3 uM; uniform float uT, uLvl, uAmp, uPix, uDay, uStyle; uniform vec3 uCol, uCol2;
const float R = ${R}.0, BOX = ${BOX}.0;
vec3 tint(float w) { return mix(mix(uCol, uCol * 0.62, uDay), mix(vec3(1.0), uCol * 0.5, uDay), w); }
vec4 lit(vec3 c, float a) { return vec4(c * a, a * mix(0.55, 1.0, uDay)); }
`;
const SPACE = `
float wave(vec3 p) { return (sin(p.x * 3.1 + uT * 1.5) + sin(p.y * 3.7 - uT * 1.9 + p.x) + sin(p.z * 3.3 + uT * 1.2 + p.y * 1.5)) / 3.0; }
vec3 warp(vec3 p) { return p * (1.0 + uAmp * wave(p)); }
vec3 proj(vec3 q) { return vec3(q.xy * (1.75 / (1.9 - q.z * 0.42)) * (R + uLvl * 12.0), q.z); }
vec4 clip(vec2 u) { return vec4(u * 2.0 / BOX, 0.0, 1.0); }
`;
const QUAD_V = HEAD + `in vec2 c; out vec2 u; void main() { u = c * BOX / 2.0; gl_Position = vec4(c, 0.0, 1.0); }`;
const QUAD_F = HEAD + `in vec2 u; out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float plasma(vec3 p) { float a = 0.0, s = 0.55; for (int i = 0; i < 5; i++) { p += 0.55 * sin(p.yzx * 1.7 + uT * (0.35 + 0.09 * float(i)) + float(i) * 1.9); a += s * (1.0 - abs(sin(p.x + p.y * 0.8 - p.z * 0.6))); p = p.zxy * 1.55; s *= 0.56; } return a; }
void main() {
  float r = length(u), rr = (R + uLvl * 12.0) * (uStyle > 1.5 ? 0.97 : 0.95), k = r / rr;
  float edge = smoothstep(BOX / 2.0, BOX / 2.0 - 50.0, r);
  vec4 c = lit(tint(0.0), (0.34 + uLvl * 0.3) * exp(-pow(r / 92.0, 2.0)) * mix(1.0, 0.7, uDay));
  // l'atmosphère : un liseré de lumière autour de la boule, plus fort vers le haut à gauche
  float side = 0.55 + 0.45 * dot(normalize(u + 1e-4), normalize(vec2(-0.6, 0.8)));
  float out1 = k > 1.0 ? exp(-(k - 1.0) * 9.0) : pow(k, 9.0);
  c += lit(tint(0.12), out1 * side * (uStyle > 1.5 ? 0.5 : 0.36) * edge);
  if (uStyle > 1.5 && k < 1.02) { // C : la bille de verre et sa lumière intérieure
    float z = sqrt(max(0.0, 1.0 - k * k)), in1 = smoothstep(1.01, 0.985, k);
    vec3 n = vec3(u / rr, z), q = uM * n;
    float p = plasma(transpose(uM) * vec3(n.xy * (1.0 - 0.28 * z), z * 0.6) * 1.9), v = smoothstep(0.42, 1.25, p);
    vec3 pc = mix(mix(uCol, uCol2, smoothstep(0.3, 1.1, p + 0.3 * n.x)), vec3(1.0), smoothstep(0.95, 1.45, p) * (1.0 - uDay) * 0.85);
    float a = v * (0.95 + uLvl * 0.4) * (1.0 - 0.55 * k * k * k);
    vec4 g = vec4(mix(vec3(0.02, 0.03, 0.09), vec3(0.93, 0.95, 1.0), uDay) * 0.45, 0.45) * in1 * (0.4 + 0.6 * k);
    c = c * (1.0 - g.a * 0.5) + g + lit(pc, clamp(a, 0.0, 1.0) * in1);
    float fr = pow(1.0 - z, 3.2); c += lit(mix(uCol, vec3(1.0), 0.45), fr * (0.25 + 0.75 * side) * in1 * 0.85);
    float hi = pow(smoothstep(0.34, 0.0, length((n.xy - vec2(-0.44, 0.66)) * mat2(0.83, 0.55, -0.55, 0.83) * vec2(0.8, 2.6))), 1.5); c += vec4(vec3(hi * 0.8), hi * 0.6) * in1;
    float lo = pow(smoothstep(0.07, 0.0, abs(k - 0.915)), 2.0) * smoothstep(0.35, 0.95, dot(normalize(u + 1e-4), normalize(vec2(0.55, -0.83)))); c += vec4(mix(uCol, vec3(1.0), 0.6) * lo * 0.55, lo * 0.3) * in1;
  } else { // le cœur
    c += lit(tint(0.1), (0.62 + uLvl * 0.3) * exp(-pow(r / (24.0 + uLvl * 14.0), 2.0)));
    c += lit(mix(vec3(1.0), uCol * 0.5, uDay), (0.85 + uLvl * 0.15) * mix(1.0, 1.0 - c.a * 0.9, uDay) * exp(-pow(r / (8.5 + uLvl * 8.0), 2.0)));
  }
  o = max(vec4(0.0), c + (hash(gl_FragCoord.xy) - 0.5) / 255.0 * step(0.004, c.a)); // (grain invisible : pas de dégradé en escalier)
}`;
// Traits : un rectangle par segment, élargi à l'écran ; bords lissés
const LINE_V = HEAD + SPACE + `in vec2 c; in vec3 a; in vec3 b; in vec2 ang; uniform float uRing, uHead; out float v; out float al; out float wt; flat out float hw;
void main() {
  vec3 A, B; float w;
  if (uRing > 0.5) { A = vec3(a.xy * (1.9 / 1.9), a.z); B = b; float f = 1.9 / (1.9 - A.z * 0.3), g = 1.9 / (1.9 - B.z * 0.3); A.xy *= f; B.xy *= g; w = 1.15; }
  else { A = proj(uM * warp(a)); B = proj(uM * warp(b)); w = 0.8; }
  hw = max(w, uPix * 1.1) / 2.0;
  vec2 d = B.xy - A.xy; d = length(d) > 1e-4 ? normalize(d) : vec2(1.0, 0.0);
  vec2 e = mix(A.xy, B.xy, c.x) + d * (c.x * 2.0 - 1.0) * 0.0; v = c.y * (hw + uPix);
  float z = mix(A.z, B.z, c.x);
  if (uRing > 0.5) {
    float t = mod(uHead - mix(ang.x, ang.y, c.x), 6.28318); if (ang.y > 6.28 && c.x > 0.5) t = mod(uHead - 6.2831, 6.28318);
    float tail = exp(-t * 2.1), hid = z < 0.0 ? smoothstep(R * 0.93, R * 1.05, length(e)) : 1.0;
    al = (0.34 + 0.12 * uDay + 0.66 * tail) * mix(0.16, 1.0, hid) * (0.7 + 0.3 * z / 1.0); al = clamp(al, 0.0, 1.0); wt = tail * 0.75; hw *= 1.0 + tail * 0.5;
    v = c.y * (hw + uPix);
  } else {
    float n = wave(mix(a, b, c.x) * 1.6 + 2.0);
    al = (0.06 + 0.36 * smoothstep(-0.1, 0.95, z)) * (0.75 + 1.1 * smoothstep(0.0, 0.85, n)); wt = 0.32 * smoothstep(0.2, 0.9, n);
  }
  gl_Position = clip(e + vec2(-d.y, d.x) * v);
}`;
const LINE_F = HEAD + `in float v; in float al; in float wt; flat in float hw; out vec4 o; void main() { o = lit(tint(wt), al * smoothstep(hw + uPix * 0.6, hw - uPix * 0.6, abs(v))); }`;
const DOT_V = HEAD + SPACE + `in vec3 a; uniform float uKind; out float al; out float wt; out float rad; out float gl2;
void main() {
  vec3 P; float s;
  if (uKind > 1.5) { P = a; s = 2.9; al = 1.0; wt = 1.0; gl2 = 1.0; }
  else {
    float n = wave(a * 1.6 + 2.0); vec3 q = uM * warp(a);
    if (uKind > 0.5) { // B : poussière de lumière, qui ondule
      float f = sin(a.x * 3.2 + uT * 0.8 + sin(a.y * 3.4 - uT * 0.6) * 1.4) * 0.6 + sin(a.z * 4.1 - uT * 0.7 + a.x * 2.0 + sin(a.y * 2.3 + uT * 0.4)) * 0.4; q *= 1.0 + 0.022 * f + 0.05 * uLvl * f;
      P = proj(q); float front = smoothstep(-1.0, 1.0, q.z), rim = 1.0 - abs(q.z);
      float li = smoothstep(0.0, 1.0, f); s = 0.36 + 0.42 * front + 0.42 * li * front; al = 0.06 + 0.42 * front * front + 0.28 * pow(rim, 4.0) + 0.5 * li * front; wt = 0.1 + 0.25 * front + 0.6 * li * front; gl2 = 0.0;
    } else { P = proj(q); float front = smoothstep(-0.75, 1.0, q.z); float li = smoothstep(-0.1, 0.85, n); s = 0.6 + 1.05 * front + 0.85 * li * front; al = 0.10 + (0.5 + 0.4 * li) * pow(front, 1.5); wt = 0.08 + 0.45 * smoothstep(0.3, 0.95, front) + 0.47 * li * front; gl2 = 0.15 + 1.25 * li * front; }
  }
  rad = s; gl_Position = clip(P.xy); gl_PointSize = 2.0 * (s * (gl2 > 0.0 ? 4.2 : 1.0) + uPix * 1.5) / uPix;
  al = min(al, 1.0);
}`;
const DOT_F = HEAD + `in float al; in float wt; in float rad; in float gl2; out vec4 o; void main() {
  float full = rad * (gl2 > 0.0 ? 4.2 : 1.0) + uPix * 1.5, d = length(gl_PointCoord * 2.0 - 1.0) * full;
  float core = smoothstep(rad + uPix * 0.6, rad - uPix * 0.6, d), g = gl2 * 0.34 * exp(-d * d / (rad * rad * 3.6)) * smoothstep(full, full * 0.6, d);
  o = lit(tint(wt), core * al) + lit(tint(0.0), g * al * (1.0 - core)); }`;

const RINGS = [[150, 0.3, 1, 0.3], [160, -0.34, -0.76, 0.3]];
export function sphereGL(canvas, style) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const prog = (vs, fs) => {
    const p = gl.createProgram();
    for (const [k, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(k); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  };
  const quad = prog(QUAD_V, QUAD_F), line = prog(LINE_V, LINE_F), dot = prog(DOT_V, DOT_F);
  const vao = (pr, attrs) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); for (const [n, size, data, div = 0] of attrs) { const b = gl.createBuffer(), l = gl.getAttribLocation(pr.p, n); if (l < 0) continue; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(l, div); } gl.bindVertexArray(null); return v; };
  const strip = [0, -1, 1, -1, 0, 1, 1, 1];
  const net = geodesic(style === 2 ? 5 : 8), dots = style === 1 ? fib(7000) : net.pts;
  const vQuad = vao(quad, [['c', 2, [-1, -1, 1, -1, -1, 1, 1, 1]]]);
  const vNet = vao(line, [['c', 2, strip], ['a', 3, net.edges.flatMap(([a]) => net.pts[a]), 1], ['b', 3, net.edges.flatMap(([, b]) => net.pts[b]), 1], ['ang', 2, net.edges.flatMap(() => [0, 0]), 1]]);
  const vDots = vao(dot, [['a', 3, dots.flat()]]);
  const SEG = 180, at = ([ro, tilt, , sq], f) => { const x = Math.cos(f) * ro, y = Math.sin(f) * ro * sq, c = Math.cos(tilt), s = Math.sin(tilt); return [x * c - y * s, x * s + y * c, -Math.sin(f)]; };
  const vRings = RINGS.map((g) => { const a = [], b = [], n = []; for (let i = 0; i < SEG; i++) { const f = i / SEG * Math.PI * 2, h = (i + 1) / SEG * Math.PI * 2; a.push(...at(g, f)); b.push(...at(g, h)); n.push(f, h); } return vao(line, [['c', 2, strip], ['a', 3, a, 1], ['b', 3, b, 1], ['ang', 2, n, 1]]); });
  const headBuf = gl.createBuffer(), vHead = gl.createVertexArray();
  gl.bindVertexArray(vHead); gl.bindBuffer(gl.ARRAY_BUFFER, headBuf); gl.bufferData(gl.ARRAY_BUFFER, 24, gl.DYNAMIC_DRAW); const la = gl.getAttribLocation(dot.p, 'a'); gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return ({ px, t, lvl, col, col2, day }) => {
    gl.viewport(0, 0, px, px); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const ry = t * 0.35, rx = 0.42 + Math.sin(t * 0.3) * 0.12, cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx);
    const M = [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy];
    const use = (pr) => { gl.useProgram(pr.p); const u = pr.u; gl.uniformMatrix3fv(u.uM ?? null, false, M); gl.uniform1f(u.uT ?? null, t); gl.uniform1f(u.uLvl ?? null, lvl); gl.uniform1f(u.uAmp ?? null, 0.03 + 0.24 * lvl); gl.uniform1f(u.uPix ?? null, BOX / px); gl.uniform1f(u.uDay ?? null, day ? 1 : 0); gl.uniform1f(u.uStyle ?? null, style); gl.uniform3fv(u.uCol ?? null, col); gl.uniform3fv(u.uCol2 ?? null, col2); };
    use(quad); gl.bindVertexArray(vQuad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    use(line);
    if (style === 0) { gl.uniform1f(line.u.uRing, 0); gl.bindVertexArray(vNet); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, net.edges.length); }
    use(dot); if (style < 2) { gl.uniform1f(dot.u.uKind, style); gl.bindVertexArray(vDots); gl.drawArrays(gl.POINTS, 0, dots.length); }
    gl.useProgram(line.p); gl.uniform1f(line.u.uRing, 1);
    const heads = [];
    RINGS.forEach((g, i) => { const f = ((t * g[2] * 0.8) % 6.28318 + 6.28318) % 6.28318; gl.uniform1f(line.u.uHead, f); gl.bindVertexArray(vRings[i]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, SEG); const p = at(g, f), k = 1.9 / (1.9 - p[2] * 0.3); if (!(p[2] < 0 && Math.hypot(p[0] * k, p[1] * k) < R * 0.98)) heads.push(p[0] * k, p[1] * k, p[2]); });
    if (heads.length) { gl.useProgram(dot.p); gl.uniform1f(dot.u.uKind, 2); gl.bindVertexArray(vHead); gl.bindBuffer(gl.ARRAY_BUFFER, headBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(heads)); gl.drawArrays(gl.POINTS, 0, heads.length / 3); }
  };
}
