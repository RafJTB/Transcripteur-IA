// PDF d'une transcription, fait dans le navigateur (rien n'est envoyé) : mise en page A4 et fichier PDF.
// Fonctions pures (sans navigateur), testables seules.
//
// Le texte est en Helvetica et Helvetica-Bold, deux des polices standard du PDF : tout lecteur de PDF les a, le
// fichier n'embarque aucune police et reste léger. Leurs lettres sont celles de l'encodage WinAnsi (français et
// langues d'Europe de l'Ouest) ; une lettre hors de cet encodage (autre alphabet, émoji) devient « ? », et la
// mise en page le compte (lost) pour que l'interface puisse le dire.
//
// Une seule mise en page (layoutTranscript) sert au fichier (pdfBytes) et à son aperçu à l'écran (pageSvg) :
// l'aperçu montre exactement les mêmes lignes, aux mêmes places, sur les mêmes pages.

import { esc } from './html.js';
import { HELVETICA, HELVETICA_BOLD } from './vendor/helvetica-widths.js';

export const A4 = { w: 595.28, h: 841.89 };
const M = 56; // marges gauche et droite (2 cm)
const W = A4.w - 2 * M; // largeur du texte
const TOP = 60; // haut du texte des pages suivantes
const BOTTOM = A4.h - 62; // dernière ligne de texte possible (au-dessus du pied de page)

const C = { ink: '#18181b', text: '#27272a', soft: '#52525b', mute: '#71717a', faint: '#a1a1aa', box: '#f4f4f5' };

// Lettres d'Unicode → codes WinAnsi (de 0x80 à 0x9F, les autres sont ceux de Latin-1)
const WIN = new Map([[0x20AC, 0x80], [0x201A, 0x82], [0x0192, 0x83], [0x201E, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x02C6, 0x88], [0x2030, 0x89], [0x0160, 0x8A], [0x2039, 0x8B], [0x0152, 0x8C], [0x017D, 0x8E], [0x2018, 0x91], [0x2019, 0x92],
  [0x201C, 0x93], [0x201D, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02DC, 0x98], [0x2122, 0x99], [0x0161, 0x9A],
  [0x203A, 0x9B], [0x0153, 0x9C], [0x017E, 0x9E], [0x0178, 0x9F],
  // proches : espaces fines et insécables, tirets et guillemets simples
  [0x202F, 0xA0], [0x2009, 0x20], [0x200A, 0x20], [0x2007, 0x20], [0x2011, 0x2D], [0x2010, 0x2D], [0x2212, 0x2D], [0x2032, 0x27]]);

/** Texte → codes WinAnsi ; lost : nombre de lettres sans équivalent (remplacées par « ? »). */
export function winAnsi(str) {
  const codes = [];
  let lost = 0;
  for (const ch of String(str ?? '').normalize('NFC')) {
    const u = ch.codePointAt(0);
    if (u === 0x200B || u === 0xFEFF || u === 0xAD) continue; // invisibles
    if (u < 0x20 || u === 0x7F) { codes.push(0x20); continue; } // retours à la ligne, tabulations
    const c = (u < 0x7F || (u >= 0xA0 && u <= 0xFF)) ? u : WIN.get(u);
    if (c == null) { codes.push(0x3F); lost++; } else codes.push(c);
  }
  return { codes, lost };
}

const widthOf = (codes, size, bold, ls = 0) => {
  const t = bold ? HELVETICA_BOLD : HELVETICA;
  let w = 0;
  for (const c of codes) w += t[c] || 0;
  return (w * size) / 1000 + ls * codes.length;
};

/** Largeur d'un texte (en points). */
export const textWidth = (str, size, bold = false, ls = 0) => widthOf(winAnsi(str).codes, size, bold, ls);

/** Coupe un texte en lignes d'au plus maxW points (aux espaces ; un mot trop long est coupé). */
export function wrapText(str, size, bold, maxW) {
  const words = String(str ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  const fits = (s) => textWidth(s, size, bold) <= maxW;
  for (let w of words) {
    const next = line ? `${line} ${w}` : w;
    if (fits(next)) { line = next; continue; }
    if (line) lines.push(line);
    // Mot plus long qu'une ligne : coupé lettre à lettre
    while (!fits(w)) {
      let k = w.length - 1;
      while (k > 1 && !fits(w.slice(0, k))) k--;
      lines.push(w.slice(0, k));
      w = w.slice(k);
    }
    line = w;
  }
  if (line) lines.push(line);
  return lines;
}

const fmtTime = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

/**
 * Prises de parole : les phrases qui se suivent d'une même personne forment un paragraphe. Sans intervenants, un
 * paragraphe s'arrête après un silence (plus de 2 s) ou au bout de 6 phrases.
 * segs : [{ text, start, spk }] ; people : [{ name, color }] ou null.
 */
export function toTurns(segs, people) {
  const turns = [];
  let cur = null;
  for (const s of segs) {
    const text = String(s.text ?? '').trim();
    if (!text) continue;
    const who = people && s.spk != null ? people[s.spk] || null : null;
    const same = cur && (people
      ? cur.spk === (s.spk ?? null)
      : (s.start ?? 0) - (cur.end ?? 0) <= 2 && cur.n < 6);
    if (same) {
      cur.text += ` ${text}`;
      cur.end = s.end ?? cur.end;
      cur.n++;
    } else {
      cur = { spk: s.spk ?? null, who: who?.name || null, color: who?.color || null, start: s.start ?? 0, end: s.end ?? s.start ?? 0, text, n: 1 };
      turns.push(cur);
    }
  }
  return turns;
}

/**
 * Met en page le PDF : en-tête (logo et nom de l'appli), titre, encadré d'infos, puis la transcription, sur autant
 * de pages A4 qu'il faut, avec le titre et le numéro de page en bas.
 * Renvoie { pages: [[élément…]], lost } ; un élément : { k: 'text', x, y (ligne de base, depuis le haut), size,
 * bold, color, str, ls } ou { k: 'rect', x, y, w, h, r, color }.
 */
export function layoutTranscript({ title = 'Transcription', info = [], turns = [], timestamps = true, label = 'Transcription' } = {}) {
  const pages = [];
  let page = null, y = 0, lost = 0;
  const text = (x, yy, str, size, { bold = false, color = C.text, ls = 0 } = {}) => {
    lost += winAnsi(str).lost;
    page.push({ k: 'text', x, y: yy, size, bold, color, str, ls });
  };
  const newPage = () => { page = []; pages.push(page); y = TOP; };
  newPage();

  // En-tête : le logo (carré noir et son T) et le nom de l'appli
  page.push({ k: 'rect', x: M, y: 42, w: 14, h: 14, r: 3.5, color: C.ink });
  text(M + 7 - textWidth('T', 9, true) / 2, 52.4, 'T', 9, { bold: true, color: '#ffffff' });
  text(M + 21, 52.2, 'Transcripteur IA', 8.5, { bold: true, color: C.soft });

  // Titre
  y = 92;
  for (const l of wrapText(title, 20, true, W)) { text(M, y, l, 20, { bold: true, color: C.ink }); y += 25; }

  // Encadré d'infos (date, durée, participants, dossier)
  const rows = info.filter(([, v]) => v);
  if (rows.length) {
    const top = y - 8, labW = 78;
    const lines = rows.map(([k, v]) => [k, wrapText(v, 8.5, true, W - 28 - labW)]);
    const h = 12 + lines.reduce((a, [, ls]) => a + ls.length * 13 + 3, 0) + 7;
    page.push({ k: 'rect', x: M, y: top, w: W, h, r: 8, color: C.box });
    let ly = top + 12 + 9;
    for (const [k, ls] of lines) {
      text(M + 14, ly, k, 8.5, { color: C.mute });
      for (const l of ls) { text(M + 14 + labW, ly, l, 8.5, { bold: true, color: C.ink }); ly += 13; }
      ly += 3;
    }
    y = top + h + 30;
  } else y += 14;

  // Transcription
  text(M, y, label.toUpperCase(), 8.5, { bold: true, color: C.soft, ls: 0.9 });
  y += 22;
  const LH = 13.5;
  for (const t of turns) {
    const head = t.who || timestamps;
    const lines = wrapText(t.text, 9.5, false, W);
    // Le nom (ou l'heure) ne reste jamais seul en bas d'une page
    if (y + (head ? 14 : 0) + LH > BOTTOM + LH) newPage();
    if (head) {
      let x = M;
      if (t.who) { text(x, y, t.who, 8.5, { bold: true, color: t.color || C.ink }); x += textWidth(t.who, 8.5, true) + 6; }
      if (timestamps) text(x, y, fmtTime(t.start), 8, { color: C.faint });
      y += 14;
    }
    for (const l of lines) {
      if (y > BOTTOM) newPage();
      text(M, y, l, 9.5, { color: C.text });
      y += LH;
    }
    y += 9;
  }

  // Pied de page : titre et numéro
  pages.forEach((p, i) => {
    page = p;
    const foot = wrapText(title, 7, false, W - 60)[0] || '';
    text(M, A4.h - 30, foot + (wrapText(title, 7, false, W - 60).length > 1 ? '…' : ''), 7, { color: C.faint });
    const n = `${i + 1} / ${pages.length}`;
    text(A4.w - M - textWidth(n, 7), A4.h - 30, n, 7, { color: C.faint });
  });
  return { pages, lost };
}

// ---------- Fichier PDF ----------

const num = (v) => (Math.round(v * 100) / 100).toString();
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => num(c / 255)).join(' ');
};
/** Chaîne PDF (octets WinAnsi), avec les caractères spéciaux échappés : le fichier reste en ASCII. */
const pdfString = (codes) => `(${codes.map((c) => (c === 0x28 || c === 0x29 || c === 0x5C ? `\\${String.fromCharCode(c)}`
  : c < 0x20 || c > 0x7E ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c))).join('')})`;
/** Texte des infos du document (titre) : UTF-16, toutes les lettres passent. */
const pdfText = (s) => `<FEFF${[...String(s)].map((ch) => {
  const u = ch.codePointAt(0);
  if (u < 0x10000) return u.toString(16).padStart(4, '0');
  const v = u - 0x10000;
  return (0xD800 + (v >> 10)).toString(16) + (0xDC00 + (v & 0x3FF)).toString(16);
}).join('').toUpperCase()}>`;

function roundRect(x, y, w, h, r) {
  // y : bas du rectangle (repère du PDF, depuis le bas)
  const k = r * 0.5523;
  return [`${num(x + r)} ${num(y)} m`, `${num(x + w - r)} ${num(y)} l`, `${num(x + w - r + k)} ${num(y)} ${num(x + w)} ${num(y + r - k)} ${num(x + w)} ${num(y + r)} c`,
    `${num(x + w)} ${num(y + h - r)} l`, `${num(x + w)} ${num(y + h - r + k)} ${num(x + w - r + k)} ${num(y + h)} ${num(x + w - r)} ${num(y + h)} c`,
    `${num(x + r)} ${num(y + h)} l`, `${num(x + r - k)} ${num(y + h)} ${num(x)} ${num(y + h - r + k)} ${num(x)} ${num(y + h - r)} c`,
    `${num(x)} ${num(y + r)} l`, `${num(x)} ${num(y + r - k)} ${num(x + r - k)} ${num(y)} ${num(x + r)} ${num(y)} c`, 'f'].join('\n');
}

function content(items) {
  const out = [];
  for (const it of items) {
    if (it.k === 'rect') out.push(`${rgb(it.color)} rg`, roundRect(it.x, A4.h - it.y - it.h, it.w, it.h, it.r || 0));
    else out.push('BT', `/${it.bold ? 'F2' : 'F1'} ${num(it.size)} Tf`, `${rgb(it.color)} rg`, `${num(it.ls || 0)} Tc`,
      `${num(it.x)} ${num(A4.h - it.y)} Td`, `${pdfString(winAnsi(it.str).codes)} Tj`, 'ET');
  }
  return out.join('\n');
}

/** Le fichier PDF (octets) des pages mises en page. */
export function pdfBytes(pages, { title = '', date = new Date() } = {}) {
  const objs = [];
  const add = (s) => objs.push(s);
  add(null); // 1 : catalogue
  add(null); // 2 : arbre des pages
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); // 3
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'); // 4
  const kids = pages.map((items) => {
    const data = content(items);
    const c = add(`<< /Length ${data.length} >>\nstream\n${data}\nendstream`);
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`);
  });
  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p2(date.getMonth() + 1)}${p2(date.getDate())}${p2(date.getHours())}${p2(date.getMinutes())}${p2(date.getSeconds())}`;
  const info = add(`<< /Title ${pdfText(title)} /Creator (Transcripteur IA) /Producer (Transcripteur IA) /CreationDate (D:${stamp}) >>`);
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
  return bytes;
}

// ---------- Aperçu ----------

/** Une page en SVG, pour l'aperçu : mêmes lignes, mêmes places que dans le PDF. */
export function pageSvg(items, label = '') {
  const body = items.map((it) => (it.k === 'rect'
    ? `<rect x="${num(it.x)}" y="${num(it.y)}" width="${num(it.w)}" height="${num(it.h)}" rx="${num(it.r || 0)}" fill="${it.color}"/>`
    : `<text x="${num(it.x)}" y="${num(it.y)}" font-size="${num(it.size)}"${it.bold ? ' font-weight="700"' : ''}${it.ls ? ` letter-spacing="${num(it.ls)}"` : ''} fill="${it.color}">${esc(it.str)}</text>`)).join('');
  return `<svg viewBox="0 0 ${A4.w} ${A4.h}" role="img" aria-label="${esc(label)}" font-family="Helvetica, Arial, 'Liberation Sans', sans-serif">${body}</svg>`;
}

