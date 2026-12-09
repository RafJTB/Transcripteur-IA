// Photos des logos (espaces partagés, réunions) : petite image carrée, gardée en texte (data:image/…).

export const PHOTO_SIZE = 128;
const MAX_CHARS = 150_000; // ≈ 110 Ko : bien au-dessus d'une photo 128 px compressée (10 à 30 Ko)

/** Une photo n'est affichée que si c'est vraiment une petite image (elle peut venir d'un autre membre). */
export function safePhoto(url) {
  return typeof url === 'string' && url.length <= MAX_CHARS && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(url) ? url : null;
}

/** Recadre au centre en carré et compresse (WebP, sinon JPEG). */
export async function squarePhoto(file, size = PHOTO_SIZE) {
  if (!file?.type?.startsWith('image/')) throw new Error('Choisis une image (JPG, PNG, WebP…).');
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('Image illisible.'); });
  const side = Math.min(bmp.width, bmp.height);
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  bmp.close?.();
  let url = cv.toDataURL('image/webp', 0.85);
  if (!url.startsWith('data:image/webp')) url = cv.toDataURL('image/jpeg', 0.85);
  if (!safePhoto(url)) throw new Error('Image trop lourde.');
  return url;
}

/** Ouvre le choix d'une image et renvoie la photo prête (ou null si annulé). */
export function pickPhoto() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => (input.files[0] ? squarePhoto(input.files[0]).then(resolve, reject) : resolve(null));
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export const photoImg = (url) => `<img class="logo-photo" src="${safePhoto(url)}" alt="" draggable="false" />`;

const CAM = '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>';
export const CAM_ICON = `<svg viewBox="0 0 24 24">${CAM}</svg>`;

/** Petit menu « Changer la photo / Retirer la photo » sous un bouton. Renvoie 'photo', 'nophoto' ou null. */
export function photoMenu(anchor) {
  document.getElementById('photo-pop')?.remove();
  return new Promise((resolve) => {
    const pop = document.createElement('div');
    pop.id = 'photo-pop';
    pop.className = 'recent-pop spc-pop photo-pop';
    pop.setAttribute('role', 'menu');
    pop.innerHTML = `<button type="button" role="menuitem" data-ph="photo"><svg viewBox="0 0 24 24">${CAM}</svg>Changer la photo</button>`
      + `<button type="button" role="menuitem" data-ph="nophoto" class="danger"><svg viewBox="0 0 24 24">${CAM}<path d="M3 3l18 18"/></svg>Retirer la photo</button>`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.top = `${Math.min(innerHeight - pop.offsetHeight - 12, r.bottom + 6)}px`;
    pop.style.left = `${Math.max(12, Math.min(innerWidth - pop.offsetWidth - 12, r.left))}px`;
    const done = (v) => { pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); resolve(v); };
    const outside = (e) => { if (!pop.contains(e.target)) done(null); };
    const key = (e) => {
      const items = [...pop.querySelectorAll('[role="menuitem"]')];
      if (e.key === 'Escape') { e.preventDefault(); done(null); anchor.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(items.indexOf(document.activeElement) + 1) % 2].focus(); }
    };
    setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); });
    pop.onclick = (e) => { const v = e.target.closest('[data-ph]')?.dataset.ph; if (v) done(v); };
    pop.querySelector('button').focus();
  });
}
