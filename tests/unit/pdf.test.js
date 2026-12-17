// PDF de la transcription (js/pdf.js) : lettres, coupure des lignes, prises de parole, pages, fichier PDF valide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A4, layoutTranscript, pageSvg, pdfBytes, textWidth, toTurns, winAnsi, wrapText } from '../../js/pdf.js';

const latin1 = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
/** Textes affichés par le PDF (chaînes des opérateurs Tj), décodés depuis WinAnsi. */
function pdfTexts(pdf) {
  const WIN = { 0x80: '€', 0x85: '…', 0x92: '’', 0x93: '“', 0x94: '”', 0x96: '–', 0x97: '—', 0x9C: 'œ', 0x8C: 'Œ' };
  return [...pdf.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map(([, s]) => s
    .replace(/\\([0-7]{3})|\\(.)/g, (_, o, c) => (o ? String.fromCharCode(parseInt(o, 8)) : c))
    .replace(/[\x80-\x9F]/g, (c) => WIN[c.charCodeAt(0)] ?? c));
}

test('winAnsi : accents, € et œ gardés ; autre alphabet remplacé par « ? » et compté', () => {
  const { codes, lost } = winAnsi('Été à 5 € — œuvre « fin »');
  assert.equal(lost, 0);
  assert.equal(codes[0], 0xC9); // É
  assert.ok(codes.includes(0x80)); // €
  assert.ok(codes.includes(0x97)); // —
  assert.ok(codes.includes(0x9C)); // œ
  assert.deepEqual(winAnsi('東京 ok').codes.slice(0, 2), [0x3F, 0x3F]);
  assert.equal(winAnsi('東京 ok').lost, 2);
  assert.equal(winAnsi('a\u202Fb').lost, 0); // espace fine insécable : proche équivalent
  assert.deepEqual(winAnsi('a\nb').codes, [0x61, 0x20, 0x62]);
});

test('wrapText : aucune ligne plus large que la place, aucun mot perdu', () => {
  const text = 'Le scan 3D intérieur est complet. On a tout le RDC et le R+1, avec les faux plafonds déposés, et le relevé des réseaux est prévu jeudi.';
  const lines = wrapText(text, 9.5, false, 200);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(textWidth(l, 9.5) <= 200 + 0.01, l);
  assert.equal(lines.join(' '), text);
  // Un mot plus long que la ligne est coupé, sans boucle sans fin
  const long = wrapText('x'.repeat(300), 10, false, 100);
  assert.ok(long.length > 1);
  assert.equal(long.join(''), 'x'.repeat(300));
});

test('toTurns : phrases d’une même personne réunies ; sans intervenants, coupure après un silence', () => {
  const people = [{ name: 'Raf', color: '#5b5bf0' }, { name: 'Julie', color: '#22b07d' }];
  const segs = [
    { text: 'Bonjour.', start: 0, end: 1, spk: 0 }, { text: 'On commence.', start: 1, end: 2, spk: 0 },
    { text: 'Oui.', start: 3, end: 4, spk: 1 }, { text: ' ', start: 4, end: 5, spk: 1 }, { text: 'Merci.', start: 6, end: 7, spk: 0 },
  ];
  const t = toTurns(segs, people);
  assert.deepEqual(t.map((x) => [x.who, x.text, x.start]), [['Raf', 'Bonjour. On commence.', 0], ['Julie', 'Oui.', 3], ['Raf', 'Merci.', 6]]);
  assert.equal(t[1].color, '#22b07d');
  const plain = toTurns([{ text: 'A.', start: 0, end: 1 }, { text: 'B.', start: 1.5, end: 2 }, { text: 'C.', start: 9, end: 10 }], null);
  assert.deepEqual(plain.map((x) => x.text), ['A. B.', 'C.']);
  assert.equal(plain[0].who, null);
});

test('layoutTranscript : en-tête, encadré, pages A4 numérotées, rien sous le pied de page', () => {
  const turns = Array.from({ length: 80 }, (_, i) => ({ who: i % 2 ? 'Julie' : 'Raf', color: '#5b5bf0', start: i * 30,
    text: `Phrase ${i} : on vérifie la maquette de synthèse, les réservations dans les voiles et le planning du gros œuvre.` }));
  const { pages, lost } = layoutTranscript({ title: 'Réunion de synthèse', info: [['Date', 'Mercredi 17 décembre 2026, 14:51'], ['Dossier', '']], turns });
  assert.equal(lost, 0);
  assert.ok(pages.length >= 3);
  const texts = (p) => p.filter((i) => i.k === 'text').map((i) => i.str);
  assert.ok(texts(pages[0]).includes('Transcripteur IA'));
  assert.ok(texts(pages[0]).includes('Réunion de synthèse'));
  assert.ok(texts(pages[0]).includes('TRANSCRIPTION'));
  assert.ok(texts(pages[0]).includes('Date'));
  assert.ok(!texts(pages[0]).includes('Dossier'), 'une info vide n’est pas écrite');
  pages.forEach((p, i) => {
    assert.ok(texts(p).includes(`${i + 1} / ${pages.length}`));
    for (const it of p.filter((x) => x.k === 'text' && x.size > 7)) assert.ok(it.y < A4.h - 50, `page ${i + 1} : ${it.str}`);
  });
  // Chaque prise de parole est là, avec son heure
  const all = pages.flatMap(texts).join('\n');
  assert.ok(all.includes('Phrase 79'));
  assert.ok(all.includes('39:30'));
  // Sans heures : pas de 00:30
  const noTs = layoutTranscript({ title: 'T', turns: turns.slice(0, 3), timestamps: false });
  assert.ok(!noTs.pages.flatMap(texts).includes('00:30'));
});

test('pdfBytes : un vrai PDF (table des objets juste, une page par page, texte lisible)', () => {
  const turns = toTurns([
    { text: 'Bonjour à tous, on fait le point sur Ledona : 1 500 € de reprise — c’est noté.', start: 0, end: 4, spk: 0 },
    { text: 'Je m’en charge (avec le BET).', start: 66, end: 70, spk: 1 },
  ], [{ name: 'Raf', color: '#5b5bf0' }, { name: 'Julie', color: '#22b07d' }]);
  const { pages } = layoutTranscript({ title: 'Réunion (Ledona)', info: [['Durée', '28 min']], turns });
  const bytes = pdfBytes(pages, { title: 'Réunion (Ledona)', date: new Date(2026, 11, 17, 14, 51) });
  assert.ok(bytes instanceof Uint8Array);
  const pdf = latin1(bytes);
  assert.ok(pdf.startsWith('%PDF-1.4\n'));
  assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  // startxref → table ; chaque entrée → « n 0 obj »
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)[1]);
  assert.ok(pdf.startsWith('xref\n', xref));
  const [, count] = /xref\n0 (\d+)\n/.exec(pdf.slice(xref));
  const offs = pdf.slice(xref).split('\n').slice(3, 2 + Number(count)).map((l) => Number(l.slice(0, 10)));
  offs.forEach((o, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, o), `objet ${i + 1}`));
  // Longueur des contenus
  for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) assert.ok(pdf.startsWith('\nendstream', m.index + m[0].length + Number(m[1])));
  assert.equal(Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(pdf)[1]), pages.length);
  assert.match(pdf, /\/BaseFont \/Helvetica \/Encoding \/WinAnsiEncoding/);
  assert.match(pdf, /\/CreationDate \(D:20261217145100\)/);
  const shown = pdfTexts(pdf);
  for (const s of ['Réunion (Ledona)', 'Raf', 'Julie', '01:06', '28 min', 'TRANSCRIPTION', '1 / 1']) assert.ok(shown.includes(s), s);
  assert.ok(shown.join(' ').includes('1 500 € de reprise — c’est noté.'));
  // Le fichier reste en ASCII après l'en-tête binaire (caractères échappés)
  assert.ok(!/[^\x00-\x7F]/.test(pdf.slice(20)));
});

test('pageSvg : aperçu d’une page, texte échappé, décrit pour les lecteurs d’écran', () => {
  const { pages } = layoutTranscript({ title: 'A <b> & "c"', turns: [{ who: null, start: 0, text: 'x < y' }] });
  const svg = pageSvg(pages[0], 'Page 1 sur 1');
  assert.match(svg, /^<svg viewBox="0 0 595\.28 841\.89" role="img" aria-label="Page 1 sur 1"/);
  assert.ok(svg.includes('A &lt;b&gt; &amp; &quot;c&quot;'));
  assert.ok(svg.includes('x &lt; y'));
  assert.ok(!svg.includes('<b>'));
});
