// Produit js/vendor/helvetica-widths.js : largeurs des lettres d'Helvetica et d'Helvetica-Bold (deux des polices
// standard du PDF, que tout lecteur de PDF connaît sans fichier de police), pour les codes 0 à 255 de l'encodage
// WinAnsi. Ces mesures servent à couper les lignes du PDF (js/pdf.js) au bon endroit.
// Source : les mesures d'Adobe (fichiers AFM des 14 polices standard) reprises par le paquet npm pdfkit (MIT).
// Usage : node tools/pdf-fonts.mjs <dossier du paquet pdfkit décompressé>   (voir js/vendor/LICENCES.md)
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = process.argv[2];
if (!dir) { console.error('Usage : node tools/pdf-fonts.mjs <dossier du paquet pdfkit>'); process.exit(1); }
const load = async (f) => (await import(pathToFileURL(resolve(dir, 'js/standard-fonts', f)).href)).default;

// Nom de la lettre de chaque code WinAnsi (null : code sans lettre)
const NAMES = new Array(256).fill(null);
const ascii = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~';
const ASCII_NAMES = 'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde'.split(' ');
[...ascii].forEach((c, i) => { NAMES[c.charCodeAt(0)] = ASCII_NAMES[i]; });
Object.assign(NAMES, {
  0x80: 'Euro', 0x82: 'quotesinglbase', 0x83: 'florin', 0x84: 'quotedblbase', 0x85: 'ellipsis', 0x86: 'dagger', 0x87: 'daggerdbl',
  0x88: 'circumflex', 0x89: 'perthousand', 0x8A: 'Scaron', 0x8B: 'guilsinglleft', 0x8C: 'OE', 0x8E: 'Zcaron', 0x91: 'quoteleft',
  0x92: 'quoteright', 0x93: 'quotedblleft', 0x94: 'quotedblright', 0x95: 'bullet', 0x96: 'endash', 0x97: 'emdash', 0x98: 'tilde',
  0x99: 'trademark', 0x9A: 'scaron', 0x9B: 'guilsinglright', 0x9C: 'oe', 0x9E: 'zcaron', 0x9F: 'Ydieresis',
});
const LATIN1 = 'space exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot hyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis'.split(' ');
LATIN1.forEach((n, i) => { NAMES[0xA0 + i] = n; });

function widths(font) {
  const names = font.glyphNames.split(' ');
  const byName = new Map(names.map((n, i) => [n, font.glyphWidths[i]]));
  byName.set('Ydieresis', byName.get('Y')); // (Ÿ : même largeur que Y, comme dans les mesures d'Adobe)
  return NAMES.map((n) => {
    if (!n) return 0;
    const w = byName.get(n);
    if (w == null) throw new Error(`${font.name} : pas de largeur pour ${n}`);
    return w;
  });
}

const reg = await load('Helvetica.mjs');
const bold = await load('HelveticaBold.mjs');
const out = `// Largeurs des lettres d'Helvetica et d'Helvetica-Bold (polices standard du PDF), en millièmes de la taille du texte,
// pour les codes 0 à 255 de l'encodage WinAnsi (0 : code sans lettre). Fichier produit par tools/pdf-fonts.mjs à partir
// des mesures d'Adobe (fichiers AFM des 14 polices standard) reprises par le paquet npm pdfkit (MIT) : voir LICENCES.md.
// Copyright (c) 1985, 1987, 1989, 1990, 1997 Adobe Systems Incorporated. All Rights Reserved.
export const HELVETICA = [${widths(reg).join(',')}];
export const HELVETICA_BOLD = [${widths(bold).join(',')}];
export const ASCENT = ${reg.ascender};
export const DESCENT = ${reg.descender};
`;
writeFileSync(new URL('../js/vendor/helvetica-widths.js', import.meta.url), out);
console.log('js/vendor/helvetica-widths.js écrit');
