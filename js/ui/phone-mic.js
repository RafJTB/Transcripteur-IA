// Un téléphone comme micro : le QR code sur la scène de « Nouvelle transcription », et la voix reçue.
// La liaison (secret, chiffrement, WebRTC) est dans js/micro-link.js ; la page du téléphone est micro.html.
// Étapes : off → open → wait → link → live, puis lost (coupure) ou left (parti) ; la personne peut revenir : live.
import { PhoneHost } from '../micro-link.js';
import { $ } from './core.js';

const OFF = { phase: 'off', name: '', muted: false, hidden: false };
let link = null; // { host, bus, url }
let info = OFF;
let listener = () => {};

/** `fn(maintenant, avant)` : appelée à chaque changement d'état du téléphone. */
export const onPhone = (fn) => { listener = fn; };
export const phoneInfo = () => info;
export const phoneLink = () => link;
export const canUsePhone = () => typeof RTCPeerConnection !== 'undefined' && !!globalThis.crypto?.subtle;

function set(change) {
  const before = info;
  info = { ...info, ...change };
  listener(info, before);
}

/** Ce que dit la scène sous le chrono, une fois le téléphone connecté. */
export function phoneText(recording) {
  if (['off', 'open', 'wait', 'link'].includes(info.phase)) return waitText();
  const who = `éléphone ${/^[aeiouhàâäéèêëîïôöùûü]/i.test(info.name) ? 'd’' : 'de '}${info.name}`;
  if (info.phase === 'lost') return `T${who} : connexion perdue, il réessaie tout seul`;
  if (info.phase === 'left') return `${info.name} a quitté la réunion`;
  if (info.muted) return `T${who} : micro coupé`;
  if (info.hidden) return `T${who} : page cachée, la voix peut se couper`;
  return recording ? `Enregistrement du t${who}` : `T${who} connecté`;
}

/** État affiché sous le QR code. */
function waitText() {
  if (info.phase === 'open') return 'Préparation…';
  if (info.phase === 'link') return `${info.name} se connecte…`;
  if (info.phase === 'left') return `${info.name} a quitté. En attente d’un téléphone…`;
  if (info.phase === 'lost') return `Connexion impossible avec ${info.name}. Essaie le même Wi-Fi.`;
  return 'En attente d’un téléphone…';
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
  svg.setAttribute('aria-label', 'QR code à scanner avec le téléphone');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/** Montre le QR code à la place du micro (`on`), ou rend sa place au micro. */
export function renderPhone(on) {
  $('#phone-join').hidden = !on;
  $('#rec-hero .recorder').hidden = on;
  const text = on ? waitText() : '';
  if ($('#phone-state').textContent !== text) $('#phone-state').textContent = text;
}

/** La voix passe par ce mélange : après une coupure, le nouveau flux s'y rebranche sans arrêter l'enregistrement. */
function makeBus() {
  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  const pull = new Audio(); // Chrome ne fait couler un son WebRTC que s'il est aussi lu par un élément audio
  pull.muted = true;
  let node = null;
  return {
    stream: out.stream,
    plug(stream) {
      node?.disconnect();
      pull.srcObject = stream;
      pull.play().catch(() => {});
      node = ctx.createMediaStreamSource(stream);
      node.connect(out);
    },
    close() { pull.srcObject = null; ctx.close().catch(() => {}); },
  };
}

/** Le son du téléphone, pour l'enregistreur (une copie : il arrête la sienne en finissant). */
export const phoneStream = () => link.bus.stream.clone();

/** Prépare le QR code. Faux si la mise en relation est impossible (pas d'Internet, service en panne). */
export async function openPhone() {
  if (link) return true;
  const mine = (link = { bus: makeBus() });
  mine.host = new PhoneHost({
    onStream: (s) => { if (link === mine) mine.bus.plug(s); },
    onState: ({ phase, name, muted, hidden }) => { if (link === mine) set({ phase, name, muted, hidden }); },
  });
  mine.url = new URL(`micro.html#${mine.host.secret}`, location.href).href;
  set({ ...OFF, phase: 'open' });
  try {
    const [svg] = await Promise.all([drawQr(mine.url), mine.host.open()]);
    if (link !== mine) return true; // une autre source a été choisie entre-temps
    $('#phone-qr').replaceChildren(svg);
    if (info.phase === 'open') set({ phase: 'wait' });
    return true;
  } catch {
    if (link !== mine) return true;
    closePhone();
    return false;
  }
}

/** Fin : le téléphone est prévenu et coupe son micro. Le QR code ne marche plus. */
export function closePhone() {
  if (!link) return;
  const { host, bus } = link;
  link = null;
  info = OFF;
  host.close().catch(() => {});
  bus.close();
  $('#phone-qr').replaceChildren();
}
window.addEventListener('pagehide', closePhone);
