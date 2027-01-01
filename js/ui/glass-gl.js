// Verre liquide « vrai » (WebGL, bibliothèque LiquidGlass) pour la pastille du menu, sur ordinateur.
// Le verre déforme ce qu'il y a derrière lui : la photo de fond et les rubriques voisines quand on le fait glisser.
// Sans WebGL, sur écran tactile ou quand le menu passe en barre (tablette, mobile), la pastille CSS reste telle quelle.

import { motionOff, onMotion } from './motion.js';

let inst = null, busy = false, again = false, photo = null, photoUrl = '';
const nav = () => document.getElementById('nav');
const pillOf = (n) => n?.querySelector(':scope > .lg-pill');

function wanted() {
  const n = nav();
  if (!n || !pillOf(n) || motionOff()) return false;
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return false;
  if (getComputedStyle(n).flexDirection !== 'column') return false; // menu en barre : pastille CSS
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

const rgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
const colors = (s) => (s.match(/rgba?\([^)]+\)/g) || []).map(rgba).filter(Boolean);
const css = (c) => `rgba(${c.r},${c.g},${c.b},${c.a})`;

async function loadPhoto(url) {
  if (url === photoUrl && photo) return photo;
  photoUrl = url; photo = null;
  if (!url) return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try { await img.decode(); } catch { return null; }
  if (url === photoUrl) photo = img;
  return img;
}

/** Calque invisible qui reproduit ce qu'il y a derrière le menu : photo floutée, voile, fonds de la barre latérale. */
async function paintScene(n, c) {
  const bg = document.querySelector('.bg-photo');
  if (!bg) return;
  const before = getComputedStyle(bg, '::before'), after = getComputedStyle(bg, '::after');
  const dpr = Math.min(2, devicePixelRatio || 1), r = n.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const chain = [];
  for (let e = n; e && e !== document.body; e = e.parentElement) chain.unshift(e);
  // Rien n'a changé (même fond, même place) : pas de nouveau dessin
  const key = JSON.stringify([before.backgroundImage, before.filter, after.backgroundImage, getComputedStyle(bg).backgroundColor, dpr, innerWidth, innerHeight,
    [r.left, r.top, r.width, r.height].map(Math.round), chain.map((e) => { const q = getComputedStyle(e); return q.backgroundColor + q.backgroundImage; })]);
  if (c.dataset.key === key) return false;
  const img = await loadPhoto(before.backgroundImage.match(/url\("?([^")]+)"?\)/)?.[1] || '');
  c.dataset.key = key;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const x = c.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, -r.left * dpr, -r.top * dpr);
  x.fillStyle = getComputedStyle(bg).backgroundColor;
  x.fillRect(r.left, r.top, r.width, r.height);
  if (img) {
    const W = innerWidth + 96, H = innerHeight + 96, k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const blur = parseFloat(before.filter.match(/blur\(([\d.]+)px/)?.[1] ?? 14);
    x.filter = `blur(${blur}px) saturate(1.45)`;
    x.drawImage(img, -48 + (W - img.naturalWidth * k) / 2, -48 + (H - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
    x.filter = 'none';
  }
  const veil = colors(after.backgroundImage);
  if (veil.length) {
    const g = x.createLinearGradient(0, 0, 0, innerHeight);
    veil.forEach((v, i) => g.addColorStop(i / Math.max(1, veil.length - 1), css(v)));
    x.fillStyle = g; x.fillRect(r.left, r.top, r.width, r.height);
  }
  // Fonds des conteneurs (barre latérale…) : couleur unie, ou moyenne d'un dégradé
  for (const e of chain) {
    const s = getComputedStyle(e), list = [rgba(s.backgroundColor), ...colors(s.backgroundImage)].filter((v) => v && v.a > 0);
    if (!list.length) continue;
    const avg = list.reduce((m, q) => ({ r: m.r + q.r / list.length, g: m.g + q.g / list.length, b: m.b + q.b / list.length, a: m.a + q.a / list.length }), { r: 0, g: 0, b: 0, a: 0 });
    const er = e.getBoundingClientRect();
    x.fillStyle = css(avg);
    x.beginPath(); x.roundRect(er.left, er.top, er.width, er.height, parseFloat(s.borderTopLeftRadius) || 0); x.fill();
  }
  return true;
}

/** Mouvements en cours qui déforment le menu : quand on le réduit ou le rouvre, il s'étire le temps de l'animation.
 * Ses mesures (getBoundingClientRect) sont alors celles du menu étiré : le fond copié serait faux et le resterait. */
function distortions(n) {
  const out = [];
  for (let e = n; e && e !== document.documentElement; e = e.parentElement) {
    for (const a of e.getAnimations()) {
      const end = a.effect?.getComputedTiming?.().endTime;
      if (a.playState === 'finished' || !Number.isFinite(end)) continue;
      if (a.effect.getKeyframes?.().some((k) => (k.transform && k.transform !== 'none') || k.scale || k.translate)) out.push(a.finished);
    }
  }
  return out;
}

// Réglages : réfraction franche au bord, centre net, reflet discret (pas de traînée lumineuse)
const CONFIG = { cornerRadius: 13, zRadius: 12, refraction: 0.7, chromAberration: 0.03, edgeHighlight: 0.04, specular: 0, fresnel: 0.6, blurAmount: 0.02, shadowOpacity: 0.22, shadowSpread: 8, shadowOffsetY: 2 };

async function start() {
  const n = nav(), pill = pillOf(n);
  const scene = document.createElement('canvas');
  scene.className = 'lg-scene';
  scene.setAttribute('aria-hidden', 'true');
  n.prepend(scene);
  await paintScene(n, scene);
  const { LiquidGlass } = await import('../vendor/liquidglass.js');
  pill.dataset.config = JSON.stringify(CONFIG);
  const lg = await LiquidGlass.init({ root: n, glassElements: [pill] });
  pill.classList.add('lg-gl');
  // Veille : la bibliothèque relit la mise en page et redessine à chaque image, même quand rien ne bouge.
  // On ne la fait tourner que pendant un changement (pastille qui glisse, rubrique, fond), puis on l'arrête.
  let idle = 0;
  const canSleep = typeof lg._renderLoop === 'function';
  const moving = () => pill.classList.contains('drag') || pill.getAnimations().some((a) => a.playState === 'running');
  const sleep = () => { if (moving()) { idle = setTimeout(sleep, 300); return; } lg._running = false; cancelAnimationFrame(lg._rafId); };
  // La bibliothèque ne sait pas que la pastille se déplace : sans ce signal, elle garderait l'image de la rubrique précédente
  let seen = '', watch = 0;
  const follow = () => {
    if (!lg._running) { watch = 0; return; }
    const r = pill.getBoundingClientRect(), now = `${r.left} ${r.top} ${r.width} ${r.height}`;
    if (now !== seen) { seen = now; lg.markChanged(); }
    watch = requestAnimationFrame(follow);
  };
  const wake = (ms = 800) => {
    if (!canSleep) return;
    clearTimeout(idle);
    if (!lg._running) { lg._running = true; lg._globalDirty = true; lg._rafId = requestAnimationFrame(() => lg._renderLoop()); }
    if (!watch) follow();
    idle = setTimeout(sleep, ms);
  };
  const pmo = new MutationObserver(() => wake());
  pmo.observe(pill, { attributes: true, attributeFilter: ['style', 'class'] });
  wake(600); // premier dessin (les rubriques sont déjà capturées par init)
  let raf = 0, dead = false;
  const repaint = () => {
    if (dead) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(async () => {
      // Menu en train de s'étirer (réduit ou rouvert) : on redessine une fois le mouvement fini, avec les vraies mesures
      const moving = distortions(n);
      if (moving.length) { Promise.allSettled(moving).then(repaint); return; }
      if (await paintScene(n, scene)) { lg.markChanged(); wake(); }
    });
  };
  // Rubriques recapturées quand elles changent (sélection, texte) : sinon le verre montrerait l'ancien état
  const relabel = (els) => { for (const e of els) { try { lg.capture?.invalidateCache?.(e); } catch { /* ignore */ } lg.markChanged(e); } };
  const mo = new MutationObserver((muts) => {
    const els = new Set();
    for (const m of muts) { const t = m.target.closest?.('#nav > :not(.lg-pill):not(.lg-scene)'); if (t) els.add(t); }
    if (els.size) { relabel(els); wake(); }
  });
  mo.observe(n, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected'], characterData: true, childList: true });
  // Fond, thème ou réglages de la photo qui changent ; taille du menu qui change
  const look = new MutationObserver(repaint);
  look.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'class'] });
  const ro = new ResizeObserver(repaint);
  ro.observe(n);
  addEventListener('resize', repaint);
  inst = { lg, pill, scene, stop() { dead = true; clearTimeout(idle); cancelAnimationFrame(watch); pmo.disconnect(); mo.disconnect(); look.disconnect(); ro.disconnect(); removeEventListener('resize', repaint); cancelAnimationFrame(raf); lg.destroy(); scene.remove(); pill.classList.remove('lg-gl'); delete pill.dataset.config; } };
}

async function sync() {
  if (busy) { again = true; return; } // (le verre se prépare encore : on refera le point juste après)
  busy = true;
  try {
    const want = wanted();
    if (want && !inst) await start();
    else if (!want && inst) { inst.stop(); inst = null; }
  } catch (e) {
    // Pas de verre WebGL : la pastille CSS reste
    console.warn('Verre liquide indisponible', e);
    try { inst?.stop(); } catch { /* ignore */ }
    inst = null;
    document.querySelectorAll('#nav > .lg-scene').forEach((c) => c.remove());
    pillOf(nav())?.classList.remove('lg-gl');
  } finally { busy = false; }
  if (again) { again = false; await sync(); }
}

export function initGlassGL() {
  let t = 0;
  const later = () => { clearTimeout(t); t = setTimeout(sync, 250); };
  addEventListener('resize', later);
  onMotion(later); // animations coupées : la pastille simple suffit
  // Après le premier affichage : le verre n'est qu'une finition, il ne doit pas retarder l'ouverture
  const go = () => sync();
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 1000 }); else setTimeout(go, 500);
}
