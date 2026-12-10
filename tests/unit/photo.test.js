// Photos des logos : seules de vraies petites images sont affichées (une photo d'espace vient d'un autre membre).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exifOrientation, photoImg, safePhoto } from '../../js/photo.js';

const OK = 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

test('photo valide : WebP, JPEG ou PNG en base64', () => {
  assert.equal(safePhoto(OK), OK);
  assert.equal(safePhoto('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(safePhoto('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
});

test('photo refusée : autre type, lien externe, script, attribut piégé, trop lourde', () => {
  for (const bad of [
    'data:image/svg+xml;base64,PHN2Zz4=', // SVG : peut contenir du script
    'https://exemple.fr/photo.jpg',
    'javascript:alert(1)',
    'data:text/html;base64,PGI+',
    `${OK}" onerror="alert(1)`,
    `data:image/webp;base64,${'A'.repeat(150_001)}`,
    null, undefined, 42, { toString: () => OK },
  ]) assert.equal(safePhoto(bad), null, String(bad).slice(0, 40));
});

test('balise image : jamais de guillemet qui casse l’attribut', () => {
  assert.equal(photoImg(OK), `<img class="logo-photo" src="${OK}" alt="" draggable="false" />`);
  assert.ok(!photoImg(`${OK}" onerror="x`).includes('onerror'));
});

test('sens de la photo (EXIF) : lu dans l’en-tête JPEG, 1 par défaut', () => {
  // JPEG minimal : SOI, APP1 « Exif » (TIFF petit-boutiste), une entrée Orientation = 6
  const tiff = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
  const app1 = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const len = app1.length + 2;
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...app1, 0xff, 0xda, 0x00, 0x02]);
  assert.equal(exifOrientation(jpg), 6);
  // Même chose en gros-boutiste, orientation 8
  const be = [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
  const app1b = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...be];
  assert.equal(exifOrientation(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, app1b.length + 2, ...app1b, 0xff, 0xda])), 8);
  // Sans EXIF, PNG, ou fichier tronqué : 1
  assert.equal(exifOrientation(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2])), 1);
  assert.equal(exifOrientation(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])), 1);
  assert.equal(exifOrientation(jpg.subarray(0, 14)), 1);
});
