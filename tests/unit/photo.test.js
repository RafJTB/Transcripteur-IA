// Photos des logos : seules de vraies petites images sont affichées (une photo d'espace vient d'un autre membre).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoImg, safePhoto } from '../../js/photo.js';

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
