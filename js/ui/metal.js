// Le métal liquide de la sphère (js/ui/sphere.js), dessiné par la puce graphique (WebGL 2) : une goutte de métal noir qui
// ondule, des reflets à la couleur du thème qui coulent dessus, et trois petites gouttes autour.
// `metalGL(canvas)` rend une fonction qui dessine une image, ou null si l'appareil ne sait pas le faire (js/ui/sphere.js
// garde alors son dessin d'origine). La déformation au doigt vient de js/ui/metal-touch.js.
const DETAIL = 48, DROP = 12, TAU = Math.PI * 2;
/** Rayon de la goutte au repos, en part de la demi-largeur du canvas. */
export const RADIUS = 0.642;
const DROPS = [[1.36, 0.5, 0.35, 0.075, 0], [1.3, -0.42, -0.45, 0.05, 2.1], [1.42, 0.38, 0.9, 0.035, 4]]; // rayon de l'orbite, vitesse, inclinaison, taille, départ

/** Sphère faite de triangles réguliers : points et ordre de dessin. */
function ball(n) {
  const g = (1 + Math.sqrt(5)) / 2, V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const pts = [], order = [], ids = new Map();
  for (const [a, b, c] of F) {
    const at = (i, j) => { // (un point commun à deux faces n'existe qu'une fois : aucune fente entre elles)
      const p = [0, 1, 2].map((k) => V[a][k] * (n - i - j) + V[b][k] * i + V[c][k] * j), l = Math.hypot(...p), key = p.map((v) => Math.round((v / l) * 1e5)).join();
      if (!ids.has(key)) { ids.set(key, ids.size); pts.push(p[0] / l, p[1] / l, p[2] / l); }
      return ids.get(key);
    };
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      if (i + j < n) order.push(at(i, j), at(i + 1, j), at(i, j + 1));
      if (i + j < n - 1) order.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  return { pts: new Float32Array(pts), order: new Uint16Array(order) };
}

const HEAD = `#version 300 es
precision highp float;
uniform mat3 uM; uniform float uT, uLvl, uDay; uniform vec3 uCol;
vec4 cam(vec3 p) { float w = 1.0 - p.z * 0.235; return vec4(p.xy * ${RADIUS}, -p.z * 0.25 * w, w); }
float wave(vec3 p) { return (sin(p.x * 2.3 + uT * 0.9 + sin(p.y * 1.9 - uT * 0.5)) + sin(p.y * 2.9 - uT * 0.8 + p.z * 1.3) + sin(p.z * 2.6 + uT * 0.7 + sin(p.x * 2.2 + uT * 0.4))) / 3.0; }
`;
// La forme : les vagues (plus fortes avec la voix), puis le doigt (point touché, étirement, creux ou bosse) et les ronds dans l'eau
const METAL_V = `${HEAD}in vec3 p; uniform vec4 uB; uniform vec3 uGrab, uPull; uniform float uBump; uniform vec4 uRip[3]; out vec3 vP, vN; out float vF;
float swell(vec3 q) { float w = wave(q * 1.3), s = wave(q * 3.4 + 5.0 + w); return 1.0 + (0.050 + 0.07 * uLvl) * w + (0.034 + 0.085 * uLvl) * s + uLvl * 0.16 * pow(max(0.0, wave(q * 4.3 - 2.0)), 3.0); }
vec3 shape(vec3 q) {
  vec3 d = uM * q; float h = swell(q), near = exp((dot(d, uGrab) - 1.0) * 6.0);
  h += uBump * exp((dot(d, uGrab) - 1.0) * 9.0);
  for (int i = 0; i < 3; i++) { float a = uRip[i].w, g = acos(clamp(dot(d, uRip[i].xyz), -0.9999, 0.9999)), o = g - a * 2.3; h += 0.075 * sin(o * 13.0) * exp(-o * o * 9.0 - a * 2.2) * step(0.0, a); }
  vec3 v = d * h * 0.95 + uPull * (near + 0.16); float r = length(v.xy) / (1.0 - v.z * 0.235); // (taille à l'écran, perspective comprise)
  if (r > 1.2) v.xy *= (1.2 + 0.3 * tanh((r - 1.2) / 0.3)) / r; // (ne sort jamais du cadre)
  return v;
}
void main() {
  if (uB.w < 0.99) { vP = uM * p * uB.w * (1.0 + 0.06 * sin(uT * 2.0 + p.y * 3.0)) + uB.xyz; vN = uM * p; vF = 0.0; }
  else {
    vec3 t = normalize(cross(p, abs(p.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))), b = cross(p, t);
    vP = shape(p); vec3 n = cross(shape(normalize(p + t * 0.012)) - vP, shape(normalize(p + b * 0.012)) - vP);
    vN = dot(n, uM * p) < 0.0 ? -n : n; vF = swell(p) - 1.0;
  }
  gl_Position = cam(vP);
}`;
// La matière : un miroir noir dans un studio sombre, rayé de fins tubes de lumière. `f` : finesse du reflet à cet endroit ; là où il
// est trop fin pour l'écran, il s'élargit et pâlit au lieu de scintiller.
const METAL_F = `${HEAD}in vec3 vP, vN; in float vF; out vec4 o;
float box(vec3 d, vec3 k, vec2 z, float s) { k = normalize(k); float t = dot(d, k); if (t <= 0.02) return 0.0; vec3 r = normalize(cross(vec3(0, 1, 0), k)); vec2 q = abs(vec2(dot(d, r), dot(d, cross(k, r))) / t); return smoothstep(z.x + s, z.x - s, q.x) * smoothstep(z.y + s, z.y - s, q.y); }
float tube(float x, float w, float f) { float k = w + f; return smoothstep(k, 0.0, abs(x)) * w / k; }
vec3 studio(vec3 d, float f) {
  float a = atan(d.x, d.z); vec3 c = mix(vec3(0.003, 0.004, 0.011), vec3(0.025, 0.033, 0.06), smoothstep(-0.5, 1.0, d.y));
  c += uCol * 0.10 * smoothstep(0.58, 0.0, abs(d.y + 0.18)) * (0.6 + 0.4 * d.x) + uCol * 0.10 * smoothstep(0.3, -0.9, d.y);
  c += mix(uCol, vec3(1.0), 0.55) * 1.9 * tube(d.y - 0.30, 0.045, f) * smoothstep(1.9, 0.9, abs(a - 0.35));
  c += uCol * 2.4 * tube(d.y + 0.34, 0.06, f) * smoothstep(2.4, 1.0, abs(a + 0.2)) + uCol * 1.2 * tube(d.y + 0.62, 0.035, f) + vec3(0.8, 0.9, 1.0) * 0.9 * tube(d.y - 0.62, 0.03, f);
  c += vec3(4.5) * box(d, vec3(-0.62, 0.72, 0.62), vec2(0.34, 0.16), 0.05 + f);
  c += mix(uCol, vec3(1.0), 0.3) * 4.0 * box(d, vec3(1.0, 0.1, -0.35), vec2(0.10, 1.4), 0.04 + f) + uCol * 3.0 * box(d, vec3(-1.0, -0.2, -0.45), vec2(0.10, 1.2), 0.05 + f);
  return c * mix(1.0, 1.15, uDay);
}
void main() {
  vec3 V = normalize(vec3(0.0, 0.0, 4.255) - vP), N = normalize(vN); float nv = clamp(dot(N, V), 0.0, 1.0); vec3 r = reflect(-V, N);
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (nv * 0.85 + vF * 1.6 + vec3(0.0, 0.10, 0.22))), f0 = vec3(0.80, 0.84, 0.90) * mix(vec3(1.0), 0.72 + 0.5 * film, 0.45);
  float hollow = 1.0 - smoothstep(-0.16, 0.05, vF); vec3 w = fwidth(r);
  vec3 c = studio(r, clamp(length(w) * 0.7, 0.0, 0.5)) * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0)) * mix(1.0, 0.45, hollow) + uCol * uLvl * 0.5 * hollow;
  c = min(c, vec3(5.0)); o = vec4(c / (1.0 + max(c.r, max(c.g, c.b))), 1.0); // (compressé avant le lissage des bords)
}`;
const QUAD_V = `#version 300 es
in vec2 p; out vec2 v; void main() { v = p; gl_Position = vec4(p, 0.999, 1.0); }`;
const HALO_F = `${HEAD}in vec2 v; out vec4 o; void main() { float r = length(v) / ${RADIUS}; vec3 c = uCol * 0.55 * (0.055 + 0.16 * uLvl) * exp(-pow(max(0.0, r - 0.9) * 3.6, 1.2)) * smoothstep(1.0, 0.72, length(v)); o = vec4(c / (1.0 + max(c.r, max(c.g, c.b))), 0.0); }`;
const POST = `#version 300 es
precision highp float;
in vec2 v; out vec4 o; uniform sampler2D a;
vec3 open(vec3 c) { return c / max(0.08, 1.0 - max(c.r, max(c.g, c.b))); }
`;
// Le halo des reflets : on garde ce qui brille, en petit, et on le floute
const DOWN_F = `${POST}uniform float uCut; void main() { vec2 q = v * 0.5 + 0.5, s = 1.0 / vec2(textureSize(a, 0)); vec3 c = vec3(0.0); for (int i = -1; i <= 1; i += 2) for (int j = -1; j <= 1; j += 2) { vec3 x = texture(a, q + vec2(i, j) * s).rgb; c += uCut > 0.0 ? open(x) : x; } c *= 0.25; float l = max(c.r, max(c.g, c.b)); o = vec4(c * max(0.0, l - uCut) / max(l, 1e-3), 1.0); }`;
const BLUR_F = `${POST}uniform vec2 uDir; void main() { vec2 q = v * 0.5 + 0.5, s = uDir / vec2(textureSize(a, 0)); vec3 c = texture(a, q).rgb * 0.1964; c += (texture(a, q + s * 1.411).rgb + texture(a, q - s * 1.411).rgb) * 0.2969; c += (texture(a, q + s * 3.294).rgb + texture(a, q - s * 3.294).rgb) * 0.0945; c += (texture(a, q + s * 5.176).rgb + texture(a, q - s * 5.176).rgb) * 0.0104; o = vec4(c, 1.0); }`;
const OUT_F = `${POST}uniform sampler2D b1, b2, b3; uniform float uDay;
void main() {
  vec2 q = v * 0.5 + 0.5; vec4 s = texture(a, q); vec3 g = texture(b1, q).rgb * 0.34 + texture(b2, q).rgb * 0.30 + texture(b3, q).rgb * 0.36;
  vec3 c = (open(s.rgb) + g * 0.30 * mix(smoothstep(1.0, 0.7, length(v)), 1.0, s.a)) * 0.95;
  c = pow(clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0), vec3(1.0 / 2.2));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0; // (grain invisible : pas de paliers dans les dégradés)
  float m = max(c.r, max(c.g, c.b)), al = max(s.a, mix(m * 0.6, m, uDay) * step(0.012, m)); o = vec4(clamp(c, 0.0, 1.0) * step(0.0001, al), al);
}`;

/** Vraie puce graphique ? Certains navigateurs la simulent avec le processeur, bien trop lent : on lit donc son nom.
    Essayé une fois, sur un canvas à part (un canvas qui a servi au métal ne peut plus servir à la sphère de points). */
let real = null;
function hasGPU() {
  if (real !== null) return real;
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }), info = gl?.getExtension('WEBGL_debug_renderer_info');
  real = !!gl && !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return real;
}

/** Prépare le dessin ; null sans vraie puce graphique. */
export function metalGL(canvas) {
  const gl = hasGPU() && canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')), FMT = half ? gl.RGBA16F : gl.RGBA8;
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [kind, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(kind); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Métal : ${gl.getProgramInfoLog(p)}`);
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name.replace('[0]', '')] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  const mesh = (size, pts, order) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, pts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0);
    if (order) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW); }
    return { v, n: order?.length };
  };
  const solid = (n) => { const b = ball(n); return mesh(3, b.pts, b.order); };
  const metal = program(METAL_V, METAL_F), halo = program(QUAD_V, HALO_F), down = program(QUAD_V, DOWN_F), blur = program(QUAD_V, BLUR_F), out = program(QUAD_V, OUT_F);
  const big = solid(DETAIL), small = solid(DROP), quad = mesh(2, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const square = () => { gl.bindVertexArray(quad.v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };

  // Les images intermédiaires, à la taille du canvas
  let size = 0, scene, plain, glow = [], used = [];
  const target = (w) => {
    const t = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, FMT, w, w);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    used.push(() => { gl.deleteTexture(t); gl.deleteFramebuffer(f); });
    return { t, f, w };
  };
  const resize = (px) => {
    used.forEach((free) => free());
    used = []; size = px;
    scene = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
    const buffers = [[FMT, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT16, gl.DEPTH_ATTACHMENT]].map(([f, at]) => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, f, px, px); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
      return r;
    });
    const s = scene;
    used.push(() => { gl.deleteFramebuffer(s); buffers.forEach((r) => gl.deleteRenderbuffer(r)); });
    plain = target(px);
    glow = [4, 8, 16].map((k) => [target(Math.ceil(px / k)), target(Math.ceil(px / k))]);
  };
  const turn = (x, y, z) => { const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]; return [c * e, a * f + b * d * e, b * f - a * d * e, -c * f, a * e - b * d * f, b * e + a * d * f, d, -b * c, a * c]; };

  /** Une image. `px` : côté du canvas ; `col` : couleur du thème (0 à 255) ; `touch` : état du doigt (js/ui/metal-touch.js). */
  return ({ px, t, lvl, col, day, touch }) => {
    if (gl.isContextLost()) return;
    if (px !== size) resize(px);
    const c = col.map((v) => (v / 255) ** 2.2), top = Math.max(...c, 0.001), ink = c.map((v) => v / top), M = turn(0.38 + Math.sin(t * 0.3) * 0.1, t * 0.12, 0.12);
    const use = ({ p, u }) => { gl.useProgram(p); gl.uniformMatrix3fv(u.uM ?? null, false, M); gl.uniform1f(u.uT ?? null, t); gl.uniform1f(u.uLvl ?? null, lvl); gl.uniform1f(u.uDay ?? null, day ? 1 : 0); gl.uniform3fv(u.uCol ?? null, ink); return u; };
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
    gl.viewport(0, 0, px, px); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    use(halo); square();
    gl.enable(gl.DEPTH_TEST);
    const u = use(metal), { grab, pull, bump, rings, near } = touch;
    gl.uniform3fv(u.uGrab, grab); gl.uniform3fv(u.uPull, pull); gl.uniform1f(u.uBump, bump); gl.uniform4fv(u.uRip, rings);
    gl.uniform4f(u.uB, 0, 0, 0, 1);
    gl.bindVertexArray(big.v); gl.drawElements(gl.TRIANGLES, big.n, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(small.v);
    DROPS.forEach(([r, speed, tilt, w, from], i) => { // les gouttes tournent autour, et viennent vers le doigt
      const a = t * speed + from, x = Math.cos(a) * r, z = Math.sin(a) * r, k = near * (0.75 - i * 0.12), b = t * 1.6 + i * (TAU / 3);
      const home = [x * Math.cos(tilt), x * Math.sin(tilt) * 0.6 + z * 0.16, z], goal = [grab[0] * 1.12 + pull[0] + Math.cos(b) * 0.2, grab[1] * 1.12 + pull[1] + Math.sin(b) * 0.2, grab[2] + 0.35];
      const at = home.map((v, j) => v + (goal[j] - v) * k), far = Math.hypot(at[0], at[1]), keep = Math.min(1, 1.4 / (far || 1));
      gl.uniform4f(u.uB, at[0] * keep, at[1] * keep, at[2], w * (1 + lvl * 0.4)); gl.drawElements(gl.TRIANGLES, small.n, gl.UNSIGNED_SHORT, 0);
    });
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, plain.f);
    gl.blitFramebuffer(0, 0, px, px, 0, 0, px, px, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    const pass = (to, from) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.bindTexture(gl.TEXTURE_2D, from.t); square(); };
    let src = plain;
    glow.forEach(([a, b], i) => {
      gl.viewport(0, 0, a.w, a.w);
      gl.useProgram(down.p); gl.uniform1f(down.u.uCut, i ? 0 : 0.85); pass(a, src);
      gl.useProgram(blur.p);
      for (let k = 0; k < 2; k++) { gl.uniform2f(blur.u.uDir, 1, 0); pass(b, a); gl.uniform2f(blur.u.uDir, 0, 1); pass(a, b); }
      src = a;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, px, px);
    use(out);
    [plain, ...glow.map(([a]) => a)].forEach((x, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x.t); gl.uniform1i(out.u[['a', 'b1', 'b2', 'b3'][i]], i); });
    square();
  };
}
