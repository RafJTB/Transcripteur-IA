// Outils communs aux tests de transcription en ligne : audio d'exemple, import, envoi, dernière transcription.
import { expect } from './helpers.js';

export const blockModels = (page) => page.route(/huggingface\.co|hf\.co/, (r) => r.abort());

/** Petit fichier WAV (3 s de son), comme un audio importé. */
export const makeWav = (seconds = 3) => {
  const sr = 16000, n = sr * seconds, ab = Buffer.alloc(44 + n * 2);
  ab.write('RIFF', 0); ab.writeUInt32LE(36 + n * 2, 4); ab.write('WAVEfmt ', 8); ab.writeUInt32LE(16, 16); ab.writeUInt16LE(1, 20); ab.writeUInt16LE(1, 22);
  ab.writeUInt32LE(sr, 24); ab.writeUInt32LE(sr * 2, 28); ab.writeUInt16LE(2, 32); ab.writeUInt16LE(16, 34); ab.write('data', 36); ab.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) ab.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
  return ab;
};

export async function importAudio(page) {
  await page.locator('#nav-rec').click();
  await page.locator('[data-tab="file"]').click();
  await page.setInputFiles('#file-input', { name: 'Point Ledona.wav', mimeType: 'audio/wav', buffer: makeWav() });
  await expect.poll(() => page.evaluate(() => !!window.__app.state.audio)).toBe(true);
}

/** Clique « Transcrire », accepte l'envoi (une fois) et garde l'audio sur ce PC. */
export async function transcribe(page, { consent = true } = {}) {
  await page.locator('#btn-transcribe').click();
  if (consent) {
    await expect(page.locator('#modal')).toBeVisible();
    await page.locator('#modal-ok').click();
  }
  await expect(page.locator('.store-box')).toBeVisible();
  await page.keyboard.press('Escape'); // audio gardé sur ce PC
}

export const lastDoc = (page) => page.evaluate(async () => (await window.__app.History.list()).sort((a, b) => b.createdAt - a.createdAt)[0]);

