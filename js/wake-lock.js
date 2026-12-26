// Écran gardé allumé pendant un enregistrement sur téléphone ou tablette : une fois verrouillé, l'appareil
// coupe le micro d'une page web. Le navigateur rend le verrou dès que la page est cachée : on le redemande au retour.

let want = false, lock = null, asking = false, onRefused = null;

async function hold() {
  if (!want || lock || asking || document.hidden) return;
  asking = true;
  try {
    const l = await navigator.wakeLock.request('screen');
    if (!want) l.release().catch(() => {}); // arrêté pendant la demande
    else {
      lock = l;
      l.addEventListener('release', () => { if (lock === l) lock = null; });
    }
  } catch { // non proposé par ce navigateur, ou refusé (batterie faible)
    if (want && !document.hidden) { onRefused?.(); onRefused = null; } // dit une seule fois
  } finally { asking = false; }
}

/** Garde l'écran allumé, ou le laisse de nouveau s'éteindre. refused : appelé si l'appareil ne le permet pas. */
export function keepScreenOn(on, refused = null) {
  if (on === want) return;
  want = on;
  onRefused = refused;
  if (on) hold();
  else { lock?.release().catch(() => {}); lock = null; }
}

document.addEventListener('visibilitychange', hold);
