// Des téléphones comme micros : la liaison entre eux et ce PC, sans interface (côté PC : js/ui/phone-mic.js).
//
// Le QR code contient un secret tiré au hasard, placé après le « # » de l'adresse : il n'est envoyé à aucun serveur.
// - Mise en relation : quelques messages passent par Supabase (Realtime, rien n'est enregistré). Ils sont
//   chiffrés avec le secret : seuls ceux qui ont vu le QR code peuvent les lire ou en écrire.
// - Voix : elle va directement du téléphone au PC (WebRTC, chiffré). Elle ne passe pas par Supabase.
// Un serveur STUN (Cloudflare) dit seulement à chaque appareil son adresse Internet. Il ne reçoit pas de son.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const RTC = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] };
const ASK_EVERY_MS = 2500;
const LOST_MS = 4000;
const GONE_MS = 45_000;

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const utf8 = (s) => new TextEncoder().encode(s);

export const newSecret = () => b64(crypto.getRandomValues(new Uint8Array(16)));
export const isSecret = (s) => /^[A-Za-z0-9_-]{22}$/.test(s);
/** Prénom affiché : court, sur une ligne, sans caractère invisible. */
export const cleanName = (s) => String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 40);

/** Secret du QR code → nom du canal (public) et clé qui chiffre les messages. L'un ne permet pas de retrouver l'autre. */
export async function derive(secret) {
  const base = await crypto.subtle.importKey('raw', unb64(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const how = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(info) });
  const room = b64(new Uint8Array(await crypto.subtle.deriveBits(how('micro/canal'), base, 128)));
  const key = await crypto.subtle.deriveKey(how('micro/messages'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { room, key };
}

export async function seal(key, msg) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8(JSON.stringify(msg))));
  return { iv: b64(iv), data: b64(data) };
}

/** Message déchiffré, ou null s'il n'a pas été écrit avec le bon secret. */
export async function unseal(key, sealed) {
  try {
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, key, unb64(sealed.data));
    return JSON.parse(new TextDecoder().decode(clear));
  } catch { return null; }
}

/** Canal de mise en relation. Pour les tests, window.__microClient remplace Supabase. */
export async function openChannel(secret, onMessage) {
  const { room, key } = await derive(secret);
  let client = window.__microClient;
  if (!client) {
    const { createClient } = await import('./vendor/supabase.js');
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  }
  const ch = client.channel(`micro:${room}`, { config: { broadcast: { self: false } } });
  ch.on('broadcast', { event: 'm' }, async ({ payload }) => {
    const msg = await unseal(key, payload || {});
    if (msg) onMessage(msg);
  });
  await new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error('relation')), 12000);
    ch.subscribe((s) => {
      if (s === 'SUBSCRIBED') { clearTimeout(late); resolve(); }
      if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') { clearTimeout(late); reject(new Error('relation')); }
    });
  });
  return {
    send: async (msg) => { await ch.send({ type: 'broadcast', event: 'm', payload: await seal(key, msg) }); },
    close: () => { client.removeChannel(ch); },
  };
}

/** Attend les adresses réseau de cet appareil (2 s au plus) : tout part ensuite en un seul message. */
export const gathered = (pc) => new Promise((resolve) => {
  if (pc.iceGatheringState === 'complete') return resolve();
  const t = setTimeout(resolve, 2000);
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); } });
});

export const read = (e) => { try { return JSON.parse(e.data) || {}; } catch { return {}; } };

/**
 * Côté PC : attend les téléphones, `max` au plus.
 * `onStream(id, flux)` : le son d'un téléphone (à nouveau appelée après une coupure).
 * `onState(liste)` : [{ id, name, phase, muted, hidden }] à chaque changement. phase : link (se connecte), live,
 * stuck (n'y arrive pas), lost (coupé après avoir marché ; il réessaie tout seul). Qui s'en va quitte la liste.
 */
export class PhoneHost {
  constructor({ max, onStream, onState }) {
    Object.assign(this, { max, onStream, onState });
    this.secret = newSecret();
    this.phones = new Map();
  }

  async open() {
    this.ch = await openChannel(this.secret, (m) => this._receive(m).catch(() => {}));
    if (this.closed) this.ch.close();
  }

  _tell() {
    if (!this.closed) this.onState([...this.phones.values()].map(({ id, name, phase, muted, hidden }) => ({ id, name, phase, muted, hidden })));
  }

  _drop(p) {
    clearTimeout(p.gone);
    p.pc?.close();
    this.phones.delete(p.id);
  }

  async _receive(m) {
    if (this.closed || m.type !== 'offer' || !m.phone || !m.id) return;
    let p = this.phones.get(m.phone);
    if (!p) {
      const name = cleanName(m.name) || 'Téléphone';
      // Page rechargée après une coupure : la même personne reprend sa place
      for (const old of this.phones.values()) if (old.name === name && ['lost', 'stuck'].includes(old.phase)) this._drop(old);
      if (this.phones.size >= this.max) { // plein : la place d'un téléphone perdu est donnée au nouveau
        const free = [...this.phones.values()].find((x) => ['lost', 'stuck'].includes(x.phase));
        if (free) this._drop(free);
      }
      if (this.phones.size >= this.max) return this.ch.send({ type: 'full', to: m.phone });
      p = { id: m.phone, name, phase: 'link', muted: false, hidden: false };
      this.phones.set(p.id, p);
      this._tell();
    }
    // Page fermée avant d'avoir abouti : plus aucune demande, le téléphone sort de la liste
    clearTimeout(p.gone);
    p.gone = setTimeout(() => { if (['link', 'stuck'].includes(p.phase) && this.phones.get(p.id) === p) { this._drop(p); this._tell(); } }, GONE_MS);
    if (p.offer?.id === m.id) return p.offer.answer && this.ch.send(p.offer.answer); // déjà traitée : la réponse est redonnée
    const offer = (p.offer = { id: m.id, answer: null });
    p.pc?.close();
    const pc = (p.pc = new RTCPeerConnection(RTC));
    const mine = () => !this.closed && p.pc === pc && this.phones.get(p.id) === p;
    pc.ontrack = (e) => { if (mine()) this.onStream(p.id, e.streams[0] || new MediaStream([e.track])); };
    pc.ondatachannel = (e) => {
      p.ctl = e.channel;
      e.channel.onmessage = (ev) => {
        if (!mine()) return;
        const { muted, hidden, bye } = read(ev);
        if (bye) this._drop(p);
        else Object.assign(p, { muted: !!muted, hidden: !!hidden });
        this._tell();
      };
    };
    pc.onconnectionstatechange = () => {
      if (!mine()) return;
      const s = pc.connectionState;
      if (s === 'connected') p.phase = 'live';
      else if (s === 'disconnected' || s === 'failed') p.phase = ['live', 'lost'].includes(p.phase) ? 'lost' : 'stuck';
      else return;
      this._tell();
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
    await pc.setLocalDescription();
    await gathered(pc);
    if (p.offer !== offer || !mine()) return;
    offer.answer = { type: 'answer', to: m.phone, id: m.id, sdp: pc.localDescription.sdp };
    await this.ch.send(offer.answer);
  }

  /** Fin de la réunion : les téléphones sont prévenus et coupent leur micro. */
  async close() {
    if (this.closed) return;
    this.closed = true;
    const all = [...this.phones.values()];
    for (const p of all) clearTimeout(p.gone);
    for (const p of all) { try { p.ctl?.send(JSON.stringify({ end: true })); } catch { /* liaison déjà coupée */ } }
    await Promise.all(all.map((p) => this.ch?.send({ type: 'end', to: p.id }).catch(() => {})));
    await new Promise((r) => setTimeout(r, 200)); // laisse partir le message de fin
    for (const p of all) p.pc?.close();
    this.ch?.close();
  }
}

/**
 * Côté téléphone : envoie le micro au PC, et refait la liaison toute seule après une coupure.
 *  - onState(phase) : link | stuck (la liaison directe n'aboutit pas) | live | lost | end | full
 */
export class PhoneMic {
  constructor({ secret, name, stream, onState }) {
    Object.assign(this, { secret, name: cleanName(name), stream, onState });
    this.id = newSecret();
    this.status = { muted: false, hidden: false };
  }

  async open() {
    this.ch = await openChannel(this.secret, (m) => this._receive(m).catch(() => {}));
    if (this.closed) return this.ch.close();
    await this._call();
  }

  async _call() {
    clearTimeout(this._retry);
    clearInterval(this._ask);
    this.pc?.close();
    this.calls = (this.calls || 0) + 1;
    if (this.calls === 3 && !this.wasLive) this.onState('stuck');
    const pc = (this.pc = new RTCPeerConnection(RTC));
    const sender = pc.addTrack(this.stream.getAudioTracks()[0], this.stream);
    this.ctl = pc.createDataChannel('ctl');
    this.ctl.onopen = () => this.tell({});
    this.ctl.onmessage = (e) => { if (read(e).end) this.close('end'); };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc || this.closed) return;
      const s = pc.connectionState;
      clearTimeout(this._retry);
      if (s === 'connected') {
        this.wasLive = true;
        this.onState('live');
        const p = sender.getParameters();
        if (p.encodings?.[0]) { p.encodings[0].maxBitrate = 48000; sender.setParameters(p).catch(() => {}); }
      } else if (s === 'disconnected' || s === 'failed') {
        if (this.wasLive) this.onState('lost');
        this._retry = setTimeout(() => this._call().catch(() => {}), s === 'failed' ? 500 : LOST_MS);
      }
    };
    await pc.setLocalDescription();
    await gathered(pc);
    if (this.pc !== pc || this.closed) return;
    this.callId = newSecret();
    const offer = { type: 'offer', phone: this.id, id: this.callId, name: this.name, sdp: pc.localDescription.sdp };
    const ask = () => this.ch.send(offer).catch(() => {});
    await ask();
    // Redemandé tant que le PC n'a pas répondu ; si la réponse ne mène à rien, tout est refait
    let tries = 0;
    this._ask = setInterval(() => {
      if (this.pc !== pc || this.closed || pc.connectionState === 'connected') return clearInterval(this._ask);
      if (++tries > 5) return this._call().catch(() => {});
      if (pc.signalingState === 'have-local-offer') ask();
    }, ASK_EVERY_MS);
  }

  async _receive(m) {
    if (this.closed || m.to !== this.id) return;
    if (m.type === 'full' || m.type === 'end') return this.close(m.type);
    if (m.type === 'answer' && m.id === this.callId && this.pc.signalingState === 'have-local-offer') await this.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
  }

  /** Dit au PC si le micro est coupé ou la page cachée. */
  tell(change) {
    Object.assign(this.status, change);
    if (this.ctl?.readyState === 'open') this.ctl.send(JSON.stringify(this.status));
  }

  close(why = 'end') {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this._retry);
    clearInterval(this._ask);
    this.stream.getTracks().forEach((t) => t.stop());
    this.tell({ bye: true });
    const { pc } = this;
    setTimeout(() => pc?.close(), 200); // laisse partir le message de départ
    this.ch?.close();
    this.onState(why);
  }
}
