// Des téléphones comme micros : le QR code sur la scène de « Nouvelle transcription », et les voix reçues.
// La liaison (secret, chiffrement, WebRTC) est dans js/micro-link.js, le mélange des voix dans js/phone-mixer.js ;
// la page du téléphone est micro.html. Le QR code reste valable pendant l'enregistrement : un retardataire peut arriver.
import { PhoneHost } from '../micro-link.js';
import { MAX_PHONES } from '../phone-mixer.js';
import { $, esc } from './core.js';

let link = null; // { host, bus, url, ready }
let phones = []; // [{ id, name, phase, muted, hidden, slot }] ; slot : entrée du mélange, et couleur de sa pastille
let listener = () => {};
let onVoices = null;

/** `fn(maintenant, avant)` : appelée avec les deux listes à chaque changement. */
export const onPhone = (fn) => { listener = fn; };
/** `fn([{ id, name, level, share }])` : ce qu'entend chaque téléphone connecté, 10 fois par seconde (null : plus personne n'écoute). */
export const onPhoneVoices = (fn) => { onVoices = fn; };
export const phoneLink = () => link;
export const canUsePhone = () => typeof RTCPeerConnection !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && !!globalThis.crypto?.subtle;
export const phonesLive = () => phones.filter((p) => p.phase === 'live').length;
/** Entendu par le PC. */
export const heard = (p) => p.phase === 'live' && !p.muted && !p.hidden;
export const phonesOk = () => phones.length > 0 && phones.every(heard);

const plural = (n) => `${n} téléphone${n > 1 ? 's' : ''}`;
const of = (name) => `éléphone ${/^[aeiouhàâäéèêëîïôöùûü]/i.test(name) ? 'd’' : 'de '}${name}`;

/** Ce qui ne va pas avec un téléphone, en une phrase. */
export function phoneTrouble(p) {
  if (p.phase === 'lost') return `T${of(p.name)} : connexion perdue, il réessaie tout seul`;
  if (p.muted) return `T${of(p.name)} : micro coupé`;
  return `T${of(p.name)} : page cachée, la voix peut se couper`;
}

/** Ce que dit la scène sous le chrono pendant l'enregistrement. */
export function phoneText() {
  const known = phones.filter((p) => ['live', 'lost'].includes(p.phase));
  if (!known.length) return 'Aucun téléphone connecté';
  const ok = known.filter(heard).length;
  if (known.length === 1) return ok ? `Enregistrement du t${of(known[0].name)}` : phoneTrouble(known[0]);
  return ok === known.length ? `Enregistrement de ${plural(ok)}` : `${ok} téléphone${ok > 1 ? 's' : ''} sur ${known.length} entendu${ok > 1 ? 's' : ''}`;
}

/** État annoncé sous le QR code. */
function waitText() {
  if (!link?.ready) return 'Préparation…';
  const n = phonesLive();
  if (n) return `${plural(n)} connecté${n > 1 ? 's' : ''}`;
  const last = phones.at(-1);
  if (last?.phase === 'link') return `${last.name} se connecte…`;
  if (last) return `Connexion impossible avec ${last.name}. Essaie le même Wi-Fi.`;
  return 'En attente d’un téléphone…';
}

/** Une pastille : initiale, prénom, puis la voix en direct ou ce qui ne va pas. */
function pill(p) {
  const why = p.phase === 'link' ? 'se connecte…' : p.phase === 'stuck' ? 'n’arrive pas à se connecter' : p.phase === 'lost' ? 'connexion perdue' : p.muted ? 'micro coupé' : p.hidden ? 'page cachée' : '';
  return `<li class="phone-pill" data-slot="${p.slot}"><b aria-hidden="true">${esc([...p.name][0].toUpperCase())}</b><span>${esc(p.name)}</span>${why ? `<em>${why}</em>` : '<i class="phone-vu" aria-hidden="true"><i></i><i></i><i></i></i>'}</li>`;
}

/** QR code en SVG : une case par carré, avec la marge blanche de 4 cases exigée par la norme. */
async function drawQr(text) {
  const { default: qrcode } = await import('../vendor/qrcode.js');
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + 8} ${n + 8}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code à scanner avec un téléphone');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

let drawn = '';
/**
 * Le QR code et les téléphones connectés. `on` : visibles ; `recording` : dans le mode focus, pour un retardataire,
 * sinon sur la scène, à la place du micro.
 */
export function renderPhone(on, recording) {
  const box = $('#phone-join');
  const home = recording ? $('#fx-join') : $('#rec-hero');
  if (box.parentElement !== home) home.append(box);
  box.hidden = !on;
  $('#rec-hero .recorder').hidden = on && !recording;
  const n = phonesLive();
  const text = on ? waitText() : '';
  const st = $('#phone-state');
  if (st.textContent !== text) st.textContent = text;
  st.classList.toggle('sr-only', n > 0); // (déjà dit par les pastilles et le bouton)
  const go = $('#phone-go');
  go.hidden = !n || recording;
  go.textContent = `Commencer avec ${plural(n)}`;
  const html = phones.map(pill).join('');
  if (html !== drawn) $('#phone-list').innerHTML = drawn = html;
  $('#phone-list').hidden = !html;
}

/** Niveau de chacun, 10 fois par seconde : les barres du téléphone le plus près de la voix montent le plus. */
function showLevels(levels) {
  onVoices?.(phones.filter((p) => p.phase === 'live').map((p) => ({ id: p.id, name: p.name, level: 0, share: 0, ...levels[p.slot] })));
  if ($('#phone-join').hidden) return;
  for (const li of $('#phone-list').children) {
    const l = levels[li.dataset.slot];
    li.style.setProperty('--v', l ? (l.level * l.share).toFixed(2) : 0);
  }
}

/** Toutes les voix passent par ce mélange : on peut arriver, partir ou revenir sans arrêter l'enregistrement. */
async function makeBus() {
  const ctx = new AudioContext();
  try {
    await ctx.audioWorklet.addModule(new URL('../phone-mixer.js', import.meta.url));
  } catch (e) { ctx.close().catch(() => {}); throw e; }
  const out = ctx.createMediaStreamDestination();
  const mix = new AudioWorkletNode(ctx, 'phone-mixer', { numberOfInputs: MAX_PHONES, numberOfOutputs: 1, outputChannelCount: [1] });
  mix.connect(out);
  mix.port.onmessage = (e) => showLevels(e.data);
  const plugs = new Map(); // slot → { node, pull }
  const unplug = (slot) => {
    const p = plugs.get(slot);
    if (!p) return;
    p.node.disconnect();
    p.pull.srcObject = null;
    plugs.delete(slot);
  };
  return {
    stream: out.stream,
    plug(slot, stream) {
      unplug(slot);
      const pull = new Audio(); // Chrome ne fait couler un son WebRTC que s'il est aussi lu par un élément audio
      pull.muted = true;
      pull.srcObject = stream;
      pull.play().catch(() => {});
      const node = ctx.createMediaStreamSource(stream);
      node.connect(mix, 0, slot);
      plugs.set(slot, { node, pull });
    },
    unplug,
    close() { [...plugs.keys()].forEach(unplug); mix.port.onmessage = null; ctx.close().catch(() => {}); },
  };
}

/** Nouvelle liste venue de la liaison : chacun garde sa place dans le mélange, celle des partis se libère. */
function update(list) {
  const before = phones;
  const kept = new Map(before.map((p) => [p.id, p.slot]));
  for (const p of before) if (!list.some((q) => q.id === p.id)) link.bus.unplug(p.slot);
  const used = new Set(list.map((p) => kept.get(p.id)));
  phones = list.map((p) => {
    let slot = kept.get(p.id);
    if (slot === undefined) { slot = 0; while (used.has(slot)) slot++; used.add(slot); }
    return { ...p, slot };
  });
  listener(phones, before);
}

/** Le son des téléphones, pour l'enregistreur (une copie : il arrête la sienne en finissant). */
export const phoneStream = () => link.bus.stream.clone();

/** Prépare le QR code. Faux si la mise en relation est impossible (pas d'Internet, service en panne). */
export async function openPhone() {
  if (link) return true;
  const mine = (link = { ready: false });
  const host = (mine.host = new PhoneHost({
    max: MAX_PHONES,
    onStream: (id, s) => { const p = link === mine && phones.find((q) => q.id === id); if (p) mine.bus.plug(p.slot, s); },
    onState: (list) => { if (link === mine) update(list); },
  }));
  mine.url = new URL(`micro.html#${host.secret}`, location.href).href;
  listener(phones, phones);
  try {
    mine.bus = await makeBus();
    if (link !== mine) { mine.bus.close(); return true; } // une autre source a été choisie entre-temps
    const [svg] = await Promise.all([drawQr(mine.url), host.open()]);
    if (link !== mine) return true;
    $('#phone-qr').replaceChildren(svg);
    mine.ready = true;
    listener(phones, phones);
    return true;
  } catch {
    if (link !== mine) return true;
    closePhone();
    return false;
  }
}

/** Fin : les téléphones sont prévenus et coupent leur micro. Le QR code ne marche plus. */
export function closePhone() {
  if (!link) return;
  const { host, bus } = link;
  link = null;
  phones = [];
  host.close().catch(() => {});
  bus?.close();
  $('#phone-qr').replaceChildren();
}
window.addEventListener('pagehide', closePhone);
