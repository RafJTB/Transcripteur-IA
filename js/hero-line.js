// Phrase de l'en-tête de l'Accueil : l'information la plus utile du moment, tirée des données de l'utilisateur.
// Par ordre de priorité : réunion imminente, actions en retard, bilan de la semaine, dernière réunion, sinon le slogan.
// Fonction pure : renvoie une liste de morceaux (texte simple, ou mis en avant avec un lien éventuel).

const DAY = 86400000;
const MIN = 60000;

export const SLOGAN = 'Transforme tes réunions en informations exploitables, 100 % sur ton appareil.';
/** Slogan quand la transcription est confiée à une IA en ligne (l'audio sort alors de l'appareil). */
export const SLOGAN_ONLINE = 'Transforme tes réunions en informations exploitables, avec l’IA de ton choix.';

const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const clip = (s, n) => { s = String(s || '').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
/** « 14 h 00 » */
export const clock = (t) => { const d = new Date(t); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`; };
/** Durée lisible : « 25 min », « 2 h », « 2 h 10 ». */
export function duration(sec) {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${String(r).padStart(2, '0')}` : `${h} h`;
}
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * @param {{ docs?: object[], actions?: object[], events?: object[], now?: number }} data
 *   docs : réunions (createdAt, durationS, title, id) ; actions : sortie de collectActions ; events : agenda
 * @returns {{ kind: string, parts: (string | { b: string, nav?: string, doc?: string, rec?: string })[] }}
 */
export function heroLine({ docs = [], actions = [], events = [], now = Date.now() } = {}) {
  // 1. Réunion de l'agenda en cours ou qui commence bientôt (dans l'heure, ou plus tard aujourd'hui dans les 3 h)
  const ev = events
    .filter((e) => e && !e.allDay && !e.cancelled && e.end > now && e.start - now <= 3 * 60 * MIN && (e.start - now <= 60 * MIN || sameDay(e.start, now)))
    .sort((a, b) => a.start - b.start)[0];
  if (ev) {
    const live = ev.start <= now;
    return {
      kind: 'event',
      parts: live
        ? ['Ta réunion ', { b: `« ${clip(ev.title, 50)} »` }, ' est en cours, ', { b: 'lance l’enregistrement', rec: ev.id }, '.']
        : ['Ta réunion ', { b: `« ${clip(ev.title, 50)} »` }, ` commence à `, { b: clock(ev.start) }, ', ', { b: 'prêt à l’enregistrer', rec: ev.id }, ' ?'],
    };
  }
  // 2. Actions en retard
  const late = actions.filter((x) => x.overdue).sort((a, b) => (a.date || 0) - (b.date || 0));
  if (late.length) {
    const x = late[0];
    return {
      kind: 'overdue',
      parts: [{ b: `${plural(late.length, 'action')} en retard`, nav: 'actions' }, late.length > 1 ? ', dont ' : ' : ', `« ${clip(x.text, 60)} »`, x.who ? ` (${x.who})` : '', '.'],
    };
  }
  const open = actions.filter((x) => !x.done).length;
  const done = docs.filter((d) => d && d.createdAt && d.status !== 'running' && d.status !== 'live');
  // 3. Bilan des 7 derniers jours
  const week = done.filter((d) => d.createdAt >= now - 7 * DAY);
  if (week.length) {
    const sec = week.reduce((a, d) => a + (d.durationS || 0), 0);
    const parts = ['Cette semaine : ', { b: plural(week.length, 'réunion'), nav: 'projects' }];
    const dur = duration(sec);
    if (sec) parts.push(open ? ', ' : ' et ', { b: dur }, /^1 (min|h)$/.test(dur) ? ' transcrite' : ' transcrites');
    if (open) parts.push(' et ', { b: `${plural(open, 'action')} à suivre`, nav: 'actions' });
    parts.push('.');
    return { kind: 'week', parts };
  }
  // 4. Dernière réunion (plus d'une semaine)
  const last = done.sort((a, b) => b.createdAt - a.createdAt)[0];
  if (last) {
    const date = new Date(last.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    const parts = ['Ta dernière réunion, ', { b: `« ${clip(last.title || 'Réunion', 50)} »`, doc: last.id }, `, date du ${date}${date.endsWith('.') ? '' : '.'}`]; // « 5 nov. » finit déjà par un point
    if (open) parts.push(' ', { b: `${plural(open, 'action')}`, nav: 'actions' }, open > 1 ? ' restent à faire.' : ' reste à faire.');
    return { kind: 'last', parts };
  }
  // 5. Aucune réunion : on présente l'appli
  return { kind: 'slogan', parts: [SLOGAN] };
}
