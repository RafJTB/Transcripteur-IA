// Outils HTML sans DOM, partagés par l'interface et les modules purs (assistant, compte rendu).

/**
 * Texte sûr à placer dans du HTML ou dans un attribut entre guillemets doubles :
 * & < > " sont remplacés. null et undefined donnent une chaîne vide.
 */
export const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
