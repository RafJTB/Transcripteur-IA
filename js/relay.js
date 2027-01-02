// Un enregistrement passe directement du téléphone au PC de la même personne, sans Google Drive (WebRTC, chiffré).
// Les deux appareils partagent un secret, rangé dans le Google Drive de l'utilisateur (Pair, js/cloud.js). Il chiffre les quelques
// messages de mise en relation qui passent par Supabase, comme pour les micros (js/micro-link.js) ; le son, lui, n'y passe jamais.
//
// Téléphone : « here » (j'ai quelque chose) → PC : « ready » → téléphone : « offer » → PC : « answer », puis la liaison directe.
// Chaque fichier : sa fiche, ses morceaux, son empreinte. Le PC la vérifie et le range AVANT de répondre « ok » ;
// le téléphone ne rend la place qu'à ce moment-là.
import { RTC, gathered, newSecret, openChannel, read } from './micro-link.js';

const PIECE = 32 * 1024, BLOCK = 1024 * 1024, FULL = 4 * 1024 * 1024; // un message ; une lecture du fichier ; ce qui peut attendre dans la liaison
const AGAIN_MS = 20_000, LINK_MS = 15_000, QUIET_MS = 30_000;
const MAX_BYTES = 2 * 1024 ** 3;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (blob) => hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));

/**
 * Téléphone. `next()` : le prochain à envoyer, { key, meta, blob } ou null ; `sent(key)` : il est bien rangé sur le PC.
 * `onState(phase, part)` : wait (cherche le PC), send (part : 0 à 1), stuck (PC trouvé, liaison directe bloquée par le réseau),
 * off (mise en relation impossible), refused (le PC n'a pas pu le ranger), done (tout est passé).
 */
export class RelaySender {
  constructor({ secret, next, sent, onState }) {
    Object.assign(this, { secret, next, sent, onState, id: newSecret(), phase: '' });
  }

  _say(phase, part = 0) { this.phase = phase; if (!this.closed) this.onState(phase, part); }

  async open() {
    this._say('wait');
    try { this.ch = await openChannel(this.secret, (m) => this._receive(m).catch(() => this._retry())); } catch (e) { this._say('off'); this.close(); throw e; }
    if (this.closed) return this.ch.close();
    this.call();
    this._again = setInterval(() => { if (!this.pc && !document.hidden) this.call(); }, AGAIN_MS);
  }

  /** « J'ai un enregistrement pour mon PC. » (redit au retour dans l'appli) */
  call() { if (!this.pc) this.ch?.send({ type: 'here', from: this.id }).catch(() => {}); }

  _drop() {
    clearTimeout(this._late);
    const pc = this.pc;
    this.pc = this.dc = null;
    this._wake?.();
    pc?.close();
  }

  /** La liaison n'a pas abouti, ou s'est coupée : l'enregistrement est toujours ici, on recommencera. */
  _retry() {
    if (this.closed) return;
    const was = this.live;
    this.live = false;
    this._drop();
    this._say(was ? 'wait' : 'stuck');
    if (was) setTimeout(() => { if (!this.closed) this.call(); }, 1500);
  }

  async _receive(m) {
    if (this.closed) return;
    if (m.type === 'ready' && m.from && !this.pc) return this._link(m.from);
    if (m.type === 'answer' && m.to === this.id && m.id === this.callId && this.pc?.signalingState === 'have-local-offer') await this.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
  }

  async _link(to) {
    const pc = (this.pc = new RTCPeerConnection(RTC)), dc = (this.dc = pc.createDataChannel('son'));
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = BLOCK;
    const mine = () => !this.closed && this.pc === pc;
    this._late = setTimeout(() => { if (mine() && !this.live) this._retry(); }, LINK_MS);
    const lost = () => { if (mine()) this._retry(); };
    let cut = 0;
    pc.onconnectionstatechange = () => {
      clearTimeout(cut);
      if (pc.connectionState === 'disconnected') cut = setTimeout(lost, 5000); // (un trou de Wi-Fi se rebouche souvent tout seul)
      else if (['failed', 'closed'].includes(pc.connectionState)) lost();
    };
    dc.onclose = lost;
    dc.onbufferedamountlow = () => this._wake?.();
    dc.onmessage = (e) => { const r = read(e); this._reply?.(r); this._wake?.(); };
    dc.onopen = () => { if (!mine()) return; clearTimeout(this._late); this.live = true; this._sendAll(mine).catch(lost); };
    await pc.setLocalDescription();
    await gathered(pc);
    if (!mine()) return;
    this.callId = newSecret();
    await this.ch.send({ type: 'offer', from: this.id, to, id: this.callId, sdp: pc.localDescription.sdp });
  }

  /** Attend que la liaison se vide (ou se coupe). */
  _room() { return new Promise((r) => { this._wake = r; }); }

  async _sendAll(mine) {
    for (let it; mine() && (it = await this.next());) {
      const { key, meta, blob } = it, dc = this.dc;
      this._say('send', 0);
      const sha = await digest(blob);
      if (!mine()) return;
      const reply = new Promise((resolve, reject) => {
        this._reply = (r) => { if (r.key === key) resolve(r); };
        const t = setInterval(() => { if (!mine()) { clearInterval(t); reject(new Error('coupé')); } }, 500);
        this._stop = () => clearInterval(t);
      });
      reply.catch(() => {});
      dc.send(JSON.stringify({ file: key, size: blob.size, mime: blob.type, sha, meta }));
      for (let at = 0; at < blob.size; at += BLOCK) {
        const buf = await blob.slice(at, at + BLOCK).arrayBuffer();
        for (let i = 0; i < buf.byteLength; i += PIECE) {
          while (mine() && dc.bufferedAmount > FULL) await this._room();
          if (!mine()) { this._stop(); return; }
          dc.send(buf.slice(i, i + PIECE));
        }
        this._say('send', Math.min(0.99, (at + buf.byteLength - dc.bufferedAmount) / blob.size));
      }
      const r = await reply;
      this._stop();
      if (!r.ok) { this._say('refused'); return this.close(); } // (le PC n'a pas pu le ranger : inutile d'insister)
      await this.sent(key);
    }
    if (mine()) { this._say('done'); this.close(); }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this._again);
    this._drop();
    this.ch?.close();
  }
}

/** PC : à l'écoute de ses propres téléphones. `save({ meta, blob })` : range l'enregistrement ; échoue s'il n'y arrive pas. */
export class RelayReceiver {
  constructor({ secret, save }) { Object.assign(this, { secret, save, id: newSecret(), links: new Map() }); }

  async open() {
    this.ch = await openChannel(this.secret, (m) => this._receive(m).catch(() => {}));
    if (this.closed) return this.ch.close();
    await this.ch.send({ type: 'ready', from: this.id }); // (un téléphone attend peut-être déjà)
  }

  async _receive(m) {
    if (this.closed) return;
    if (m.type === 'here') return this.ch.send({ type: 'ready', from: this.id });
    if (m.type !== 'offer' || m.to !== this.id || !m.from) return;
    this.links.get(m.from)?.close();
    const pc = new RTCPeerConnection(RTC);
    this.links.set(m.from, pc);
    const end = () => { pc.close(); if (this.links.get(m.from) === pc) this.links.delete(m.from); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) end(); };
    pc.ondatachannel = (e) => this._listen(e.channel, end);
    await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
    await pc.setLocalDescription();
    await gathered(pc);
    await this.ch.send({ type: 'answer', to: m.from, id: m.id, sdp: pc.localDescription.sdp });
  }

  _listen(dc, end) {
    dc.binaryType = 'arraybuffer';
    let now = null, quiet = 0, chain = Promise.resolve();
    const tell = (o) => { if (dc.readyState === 'open') dc.send(JSON.stringify(o)); };
    const beat = () => { clearTimeout(quiet); if (now) quiet = setTimeout(end, QUIET_MS); };
    dc.onclose = () => { clearTimeout(quiet); now = null; end(); };
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const h = read(e);
        now = typeof h.file === 'string' && h.size > 0 && h.size <= MAX_BYTES ? { ...h, got: 0, parts: [] } : null;
        if (!now) return tell({ key: h.file, ok: false });
      } else if (now) { now.parts.push(e.data); now.got += e.data.byteLength; }
      beat();
      if (!now || now.got < now.size) return;
      const f = now;
      now = null;
      clearTimeout(quiet);
      chain = chain.then(async () => {
        let ok = false;
        try {
          const blob = new Blob(f.parts, { type: /^(audio|video)\//.test(f.mime) ? f.mime : 'audio/webm' });
          if (blob.size === f.size && await digest(blob) === f.sha) { await this.save({ meta: f.meta, blob }); ok = true; }
        } catch (err) { console.warn('Enregistrement du téléphone pas rangé :', err); }
        tell({ key: f.file, ok });
      });
    };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const pc of this.links.values()) pc.close();
    this.links.clear();
    this.ch?.close();
  }
}
