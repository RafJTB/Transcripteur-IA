// Mesure de fluidité (pour le support) : à chaque changement de page depuis le menu, on note la durée des images
// et le mouvement réellement affiché par la goutte de verre. Sert à diagnostiquer, sur l'appareil de l'utilisateur,
// une pastille qui « saute » au lieu de glisser. Activée par le bouton de la page Aide ou par « ?fluide » dans l'adresse.
// Rien n'est envoyé : le relevé reste affiché à l'écran (à capturer).

const DROP_MS = 520; // durée du mouvement de la goutte (voir liquid-tabs.js)
let panel = null;
const runs = [];

const label = (b) => (b?.querySelector('span, small')?.textContent || b?.getAttribute('aria-label') || b?.dataset.nav || '?').trim();
const edges = (el) => { const r = el.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; };

function onNav(e) {
  const nav = e.currentTarget;
  const b = e.target.closest('[data-nav]');
  const pill = nav.querySelector(':scope > .lg-pill');
  if (!b || b.parentElement !== nav || !pill || b.classList.contains('active')) return;
  // gaps : durée de chaque image pendant le mouvement de la goutte ; shown : temps avant la première image de la nouvelle page
  const rec = { from: label(nav.querySelector(':scope > [data-nav].active')), to: label(b), gaps: [], steps: 0, seen: null, progress: null, shown: null };
  const t0 = performance.now();
  let last = t0, prev = edges(pill);
  let n = 0;
  const step = (t) => {
    if (++n === 2) rec.shown = Math.max(0, Math.round(t - t0)); // fin de la première image de la nouvelle page
    if (rec.seen != null && t - t0 - rec.seen <= DROP_MS + 40) rec.gaps.push(t - last); // pendant le mouvement seulement
    last = t;
    const now = edges(pill);
    if (now.some((v, i) => Math.abs(v - prev[i]) > 0.5)) rec.steps++;
    prev = now;
    const a = pill.getAnimations().find((x) => !(x instanceof CSSTransition));
    // Où en est la goutte la première fois qu'on la voit partir : proche de 0 si tout va bien,
    // proche de la fin si le navigateur était occupé au moment où elle aurait dû glisser
    if (a && rec.seen == null) { rec.seen = Math.round(t - t0); rec.progress = Math.round(Number(a.currentTime) || 0); }
    if (t - t0 < DROP_MS + 600) requestAnimationFrame(step);
    else { runs.unshift(rec); runs.length = Math.min(runs.length, 8); render(); }
  };
  requestAnimationFrame(step);
}

function verdict(r) {
  if (r.seen == null) return ['err', 'saute'];
  const worst = Math.max(0, ...r.gaps);
  if (r.steps >= 8 && worst < 70) return ['ok', 'fluide'];
  if (r.steps >= 4 && worst < 150) return ['warn', 'saccadé'];
  return ['err', 'saute'];
}

function render() {
  if (!panel) return;
  const ver = document.querySelector('meta[name="app-version"]')?.content || '';
  const ua = navigator.userAgent.match(/(iPad|iPhone|Macintosh|Windows|Android|Linux)/)?.[1] || '';
  const sf = navigator.userAgent.match(/Version\/([\d.]+).*Safari/)?.[1];
  const list = runs.length
    ? runs.map((r) => {
      const [cls, word] = verdict(r);
      const worst = Math.round(Math.max(0, ...r.gaps));
      const long = r.gaps.filter((g) => g > 50).length;
      const start = r.seen == null ? 'aucun mouvement vu' : `partie à +${r.seen} ms, déjà à ${r.progress} / ${DROP_MS} ms`;
      return `<li class="${cls}"><b>${r.from} → ${r.to}</b> · <em>${word}</em><br>pendant le mouvement : ${r.steps} étapes · image la plus longue ${worst} ms · ${long} image${long > 1 ? 's' : ''} > 50 ms<br>page affichée à +${r.shown} ms · ${start}</li>`;
    }).join('')
    : '<li>Change de page avec le menu (dans les deux sens), puis fais une capture de ce cadre.</li>';
  panel.innerHTML = `<div class="fl-head"><b>Mesure de fluidité</b><span>${ver}${ua ? ` · ${ua}` : ''}${sf ? ` · Safari ${sf}` : ''}</span></div>
    <ul>${list}</ul>
    <div class="fl-acts"><button type="button" class="btn sm" data-fl="clear">Effacer</button><button type="button" class="btn sm" data-fl="close">Fermer</button></div>`;
}

export function startFluidity() {
  if (panel) return;
  panel = document.createElement('div');
  panel.className = 'fluid-panel';
  panel.setAttribute('role', 'status');
  panel.addEventListener('click', (e) => {
    const a = e.target.closest('[data-fl]')?.dataset.fl;
    if (a === 'clear') { runs.length = 0; render(); }
    if (a === 'close') stopFluidity();
  });
  document.body.append(panel);
  document.querySelector('#nav')?.addEventListener('click', onNav, true);
  render();
}

export function stopFluidity() {
  document.querySelector('#nav')?.removeEventListener('click', onNav, true);
  panel?.remove();
  panel = null;
}

export function bindFluidity() {
  const b = document.querySelector('#help-fluid');
  if (b) b.onclick = () => startFluidity();
  try { if (new URLSearchParams(location.search).has('fluide')) startFluidity(); } catch { /* ignore */ }
}
