// Mélange de plusieurs téléphones posés dans la même pièce (AudioWorklet).
// Chacun entend aussi les voisins, un peu plus tard : tout additionner double les voix et abîme le texte.
// Le son se partage donc entre les micros selon ce qu'ils entendent (partage de gain) : celui qui est le plus près
// de la personne qui parle prend presque tout ; si deux personnes parlent ensemble, leurs deux micros restent ouverts.

// Il faut le son brut des micros (sans réglage automatique du volume, voir js/micro-phone.js) : sinon tous semblent aussi proches.

export const MAX_PHONES = 8;
const HZ = 10; // nouvelles du niveau de chacun, par seconde
const LOUD = 0.05; // volume visé pour la voix : le son brut d'un téléphone est faible
const MAX_VOL = 10;

export class PhoneMixer {
  constructor(rate) {
    this.rate = rate;
    this.phones = [];
    this.vol = 1;
  }

  /** `inputs[i]` : son du téléphone n° i (ou rien), `out` : le mélange. */
  process(inputs, out) {
    const n = out.length;
    const dt = n / this.rate;
    const near = (s) => 1 - Math.exp(-dt / s);
    const lowK = 1 - Math.exp((-2 * Math.PI * 200) / this.rate); // les graves (ventilation) ne comptent pas
    out.fill(0);
    let total = 0;
    let voice = false;
    for (let i = 0; i < Math.max(inputs.length, this.phones.length); i++) {
      const x = inputs[i];
      const p = (this.phones[i] ??= { on: false, low: 0, env: 0, slow: 0, floor: 0, heard: 0, gain: 0, score: 0 });
      p.on = !!x?.length;
      p.score = 0;
      if (!p.on) { p.env = p.slow = p.floor = p.heard = 0; continue; }
      let sum = 0;
      for (let k = 0; k < n; k++) { p.low += lowK * (x[k] - p.low); const v = x[k] - p.low; sum += v * v; }
      const pow = sum / n + 1e-10;
      p.env += (pow - p.env) * near(pow > p.env ? 0.015 : 0.15);
      if (pow > 1e-9) { // (silence numérique, micro coupé ou paquets perdus : rien à apprendre)
        // Bruit de fond du micro : baisse tout de suite, remonte lentement. La voix est jugée par rapport à lui,
        // pour qu'un téléphone plus sensible ne l'emporte pas. (0,4 s d'écoute d'abord : les premiers instants sont plus faibles)
        p.slow = p.slow ? p.slow + (pow - p.slow) * near(0.3) : pow;
        p.heard += dt;
        if (p.heard > 0.4) p.floor = p.floor && p.floor < p.slow ? p.floor * (1 + 0.1 * dt) : p.slow;
      }
      p.score = p.floor ? (p.env / p.floor) ** 2 : 0; // (au carré : le plus proche l'emporte nettement)
      total += p.score;
      if (p.floor && p.env > p.floor * 16) voice = true;
    }
    for (let i = 0; i < this.phones.length; i++) {
      const p = this.phones[i];
      const want = total ? p.score / total : 0;
      const g0 = p.gain;
      p.gain += (want - g0) * near(want > g0 ? 0.02 : 0.08);
      if (!p.on) continue;
      const x = inputs[i], step = (p.gain - g0) / n;
      for (let k = 0, g = g0; k < n; k++) out[k] += x[k] * (g += step);
    }
    // Volume du mélange : monte doucement pendant qu'on parle (jamais dans un silence), baisse vite si c'est trop fort
    let sum = 0;
    for (let k = 0; k < n; k++) sum += out[k] * out[k];
    this.env = (this.env || 0) + (sum / n - (this.env || 0)) * near(0.2);
    const want = Math.min(MAX_VOL, Math.max(1, LOUD / Math.sqrt(this.env + 1e-10)));
    const v0 = this.vol;
    if (voice || want < v0) this.vol += (want - v0) * near(want < v0 ? 0.3 : 3);
    for (let k = 0; k < n; k++) out[k] = Math.max(-1, Math.min(1, out[k] * (v0 + ((this.vol - v0) * k) / n)));
  }

  /** Pour l'écran, téléphone par téléphone : force de la voix (0 à 1, au-dessus du bruit de fond) et part dans le mélange. */
  levels() {
    return this.phones.map((p) => ({
      level: p.on && p.floor ? Math.min(1, Math.max(0, (10 * Math.log10(p.env / p.floor) - 6) / 24)) : 0,
      share: p.on ? p.gain : 0,
    }));
  }
}

if (globalThis.registerProcessor) {
  registerProcessor('phone-mixer', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.mixer = new PhoneMixer(sampleRate);
      this.wait = 0;
    }

    process(inputs, [out]) {
      this.mixer.process(inputs.map((ch) => ch[0]), out[0]);
      if ((this.wait -= out[0].length) <= 0) {
        this.wait = sampleRate / HZ;
        this.port.postMessage(this.mixer.levels());
      }
      return true;
    }
  });
}
