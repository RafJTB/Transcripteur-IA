// Assistant : type de demande, choix des extraits, messages pour le modèle, mise en forme de la réponse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskOf, isFollowUp, buildContext, buildMessages, renderAnswer, answerPlainText, citedRefs, splitFollowUps, FOLLOW_UPS, SYSTEM_PROMPT, TASKS } from '../../js/assistant.js';

const DAY = 86400000;
const NOW = new Date('2026-11-20T10:00:00').getTime();

/** Réunion de test : une phrase par segment, intervenants en alternance. */
function meeting(id, title, texts, { ago = 1, names = ['Raf', 'Julie'], step = 20, summary } = {}) {
  return {
    id, title, createdAt: NOW - ago * DAY, durationS: texts.length * step,
    segments: texts.map((text, i) => ({ text, start: i * step, end: i * step + step - 1, spk: i % names.length })),
    speakers: names.map((name) => ({ name })),
    ...(summary ? { summary } : {}),
  };
}
const ledona = meeting('d1', 'Point équipe projet Ledona', [
  'Bonjour, on fait le point sur Ledona.',
  'Pour Ledona, on valide le scan 3D intérieur, il est complet.',
  'Il faut intégrer les données du scan dans Revit avant vendredi.',
  'Julie, tu peux t’en charger ?',
  'Oui, je m’en occupe.',
  'On part sur des familles BIM génériques pour les menuiseries.',
]);
const chantier = meeting('d2', 'Réunion chantier Gros Œuvre', ['Le coulage de la dalle du R+2 est prévu lundi.', 'Il faut vérifier la livraison de la grue.'], { ago: 3 });
const src = (docs) => docs.map((doc) => ({ doc, items: [] }));

test('taskOf reconnaît le type de demande', () => {
  const cases = {
    'Questionne-moi sur ce dossier': 'quiz',
    'Peux-tu me poser des questions sur la réunion Ledona ?': 'quiz',
    'pose moi 5 questions': 'quiz',
    'teste-moi': 'quiz',
    'fais moi réviser le dossier': 'quiz',
    'Résume ma dernière réunion': 'summary',
    'fais le point sur le chantier': 'summary',
    'Rédige un mail à Julie pour le planning': 'draft',
    'Quelles décisions cette semaine ?': 'list',
    'Quelles actions restent à faire ?': 'list',
    'Qui gère le lot CVC ?': 'qa',
  };
  for (const [q, t] of Object.entries(cases)) assert.equal(taskOf(q), t, q);
});

test('isFollowUp : réponses de quiz et relances', () => {
  assert.equal(isFollowUp("C'est Julie qui gère", 'quiz'), true);
  assert.equal(isFollowUp('je ne sais pas', 'quiz'), true);
  assert.equal(isFollowUp('stop', 'quiz'), false, 'arrêter le quiz');
  assert.equal(isFollowUp('Résume la réunion', 'quiz'), false, 'nouvelle demande explicite');
  assert.equal(isFollowUp('pourquoi ?', 'qa'), true);
  assert.equal(isFollowUp('développe le deuxième point', 'qa'), true);
  assert.equal(isFollowUp('quel est le budget du lot plomberie validé lundi', 'qa'), false);
});

test('buildContext : question précise → passages trouvés, cités avec la réunion', () => {
  const r = buildContext('Quand faut-il intégrer le scan dans Revit ?', src([ledona, chantier]), { now: NOW });
  assert.equal(r.task, 'qa');
  assert.ok(r.hits > 0);
  assert.ok(r.refs.some((x) => /Revit/.test(x.text)));
  assert.match(r.context, /\[R1\]/);
  assert.match(r.context, /Point équipe projet Ledona/);
  assert.match(r.context, /Périmètre : toutes les réunions/);
});

test('buildContext : quiz sur un dossier → aperçu réparti de toute la réunion + périmètre nommé', () => {
  const texts = Array.from({ length: 120 }, (_, i) => `Phrase ${i} sur le lot ${i % 5}.`);
  const long = meeting('d3', 'Synthèse Ledona', texts, { summary: 'Lancement du scan 3D.' });
  const r = buildContext('questionne-moi sur ce dossier', src([long]), { budget: 5000, scoped: true, scopeLabel: 'Ledona', now: NOW });
  assert.equal(r.task, 'quiz');
  assert.equal(r.refs[0].type, 'resume', 'le résumé écrit vient en premier');
  const starts = r.refs.filter((x) => x.type === 'extrait').map((x) => x.start);
  assert.ok(starts[0] === 0, 'début de la réunion');
  assert.ok(Math.max(...starts) > texts.length * 20 * 0.8, 'jusqu’à la fin de la réunion');
  assert.match(r.context, /Périmètre choisi par l'utilisateur : « Ledona »/);
  assert.ok(r.context.length < 5000 + 1500, 'budget respecté');
});

test('buildContext : « ma dernière réunion » vise la plus récente', () => {
  const r = buildContext('Résume ma dernière réunion', src([chantier, ledona]), { now: NOW });
  assert.ok(r.refs.length > 0);
  assert.ok(r.refs.every((x) => x.doc.id === 'd1'));
});

test('buildContext : réunion nommée dans la question', () => {
  const r = buildContext('Fais une synthèse de la réunion chantier', src([ledona, chantier]), { now: NOW });
  assert.ok(r.refs.every((x) => x.doc.id === 'd2'));
});

test('buildMessages : extraits + consigne de la tâche dans la question (modèle local)', () => {
  const m = buildMessages('Questionne-moi', 'EXTRAITS', [], { task: 'quiz' });
  assert.equal(m[0].role, 'system');
  assert.equal(m[0].content, SYSTEM_PROMPT);
  assert.equal(m.length, 2);
  assert.match(m[1].content, /^EXTRAITS/);
  assert.ok(m[1].content.includes(TASKS.quiz));
});

test('buildMessages : extraits dans la consigne système (Claude) et historique', () => {
  const hist = [{ q: 'Q1', a: 'Réponse [R1].' }, { q: 'Q2', a: 'Autre [R2, R3].' }];
  const m = buildMessages('Q3', 'EXTRAITS', hist, { contextInSystem: true, task: 'qa' });
  assert.match(m[0].content, /<extraits>\nEXTRAITS\n<\/extraits>/);
  assert.deepEqual(m.map((x) => x.role), ['system', 'user', 'assistant', 'user', 'assistant', 'user']);
  assert.equal(m.at(-1).content, 'Q3');
  assert.equal(m[2].content, 'Réponse.', 'renvois retirés quand les extraits changent');
  const kept = buildMessages('Q3', 'X', hist, { contextInSystem: true, keepRefs: true });
  assert.equal(kept[2].content, 'Réponse [R1].');
  const short = buildMessages('Q3', 'X', hist, { maxTurns: 1 });
  assert.equal(short.length, 4, 'un seul échange gardé');
});

test('renderAnswer : listes, gras et sources cliquables', () => {
  const refs = [{ n: 1, doc: { id: 'd1', title: 'Réunion' }, i: 2, start: 65, text: 't' }, { n: 2, doc: { id: 'd1', title: 'Réunion' }, i: 4, start: 90, text: 't' }];
  const html = renderAnswer('**Points** clés [R1, R2] :\n- Scan validé [R1]\n- Revit\n- Navisworks\n<script>', refs);
  assert.match(html, /<b>Points<\/b>/);
  assert.match(html, /<ul><li>/);
  assert.equal((html.match(/class="src"/g) || []).length, 3);
  assert.match(html, /title="Réunion · 01:05"/);
  assert.ok(!html.includes('<script>'), 'texte échappé');
});

test('renderAnswer : une liste dont les points citent une réunion devient des cartes, avec le passage à réécouter', () => {
  const doc = { id: 'd1', title: 'Point <Ledona>', createdAt: Date.UTC(2026, 11, 21, 12), audioId: 'a1' };
  const refs = [
    { n: 1, doc, i: 2, start: 65.4, text: 'On valide le scan', type: 'decision', who: 'Julie' },
    { n: 2, doc: { ...doc, id: 'd2', audioId: null }, i: 4, start: 90, text: 'Relancer le BET', type: 'action' },
    { n: 3, doc, i: 0, start: 0, text: 'Résumé', type: 'resume' },
  ];
  const html = renderAnswer('- Scan validé [R1, R2]\n- BET à relancer [R2]\n- Résumé [R3]\n- Sans source', refs);
  assert.equal((html.match(/class="an-card[ "]/g) || []).length, 4);
  assert.match(html, /<li class="an-card dec">Scan validé<span class="an-foot"><button[^>]*data-clip="d1" data-t="65"[^>]*>.*?<time>01:05<\/time>/, 'écoute au moment cité, sans numéro de source dans le texte');
  assert.match(html, /data-ref="1"[^>]*>Julie · Point &lt;Ledona&gt; · /, 'qui, réunion et date ; titre échappé');
  assert.match(html, /<li class="an-card act">/);
  assert.equal((html.match(/data-clip/g) || []).length, 1, 'pas de lecture sans audio ni pour un résumé écrit');
  assert.ok(!renderAnswer('- Scan [R1]\n- Revit\n- IFC', refs).includes('an-card'), 'liste peu sourcée : elle reste une liste');
  assert.ok(!renderAnswer('- Lot CVC [R1]\n  - gaines [R2]', refs).includes('an-card'), 'liste imbriquée : elle reste une liste');
});

test('renderAnswer : une puce dont le texte n’est pas encore arrivé ne s’affiche pas', () => {
  // Réponse en cours d'écriture : « Décisions », puis une puce encore vide
  for (const partial of ['**Décisions**\n-', '**Décisions**\n- ', 'Étapes :\n1.', '*']) {
    const html = renderAnswer(partial, []);
    assert.ok(!/<p>(?:[-*•]|1\.)<\/p>/.test(html), `pas de puce seule pour ${JSON.stringify(partial)} : ${html}`);
  }
  assert.match(renderAnswer('**Décisions**\n- Scan validé', []), /<li>Scan validé<\/li>/, 'le texte arrivé s’affiche');
});

test('citedRefs : sources citées, ou repli', () => {
  const refs = [1, 2, 3].map((n) => ({ n, doc: { id: 'd' }, text: String(n) }));
  assert.deepEqual(citedRefs('Voir [R3] et [Source R2]', refs).map((r) => r.n), [3, 2]);
  assert.deepEqual(citedRefs('Sans source', refs).map((r) => r.n), [1, 2]);
  assert.deepEqual(citedRefs('Sans source', refs, 4, false), [], 'quiz : pas de repli');
});

test('renderAnswer : titres, listes numérotées et imbriquées, italique, code', () => {
  const html = renderAnswer('## Synthèse du lot\nLe *planning* est **validé**, voir `IFC 4`.\n1. Scan 3D\n2. Revit\n   - export IFC\n   - contrôle\n\n3. Navisworks\n---\n4) Fin', []);
  assert.match(html, /^<h4>Synthèse du lot<\/h4>/, 'titre Markdown → titre');
  assert.match(html, /<i>planning<\/i>/);
  assert.match(html, /<b>validé<\/b>/);
  assert.match(html, /<code>IFC 4<\/code>/);
  assert.match(html, /<ol><li>Scan 3D<\/li><li>Revit<ul><li>export IFC<\/li><li>contrôle<\/li><\/ul><\/li><li>Navisworks<\/li><\/ol>/, 'une ligne vide ne coupe pas la liste, sous-liste en retrait');
  assert.match(html, /<ol start="4"><li>Fin<\/li><\/ol>/, 'la numérotation reprend où elle en était');
  assert.ok(!html.includes('---'), 'trait de séparation retiré');
  assert.equal(renderAnswer('5 * 3 = 15 * 1', []), '<p>5 * 3 = 15 * 1</p>', 'une multiplication n’est pas de l’italique');
});

test('renderAnswer : tableau (en-tête, sources, texte échappé), même incomplet pendant l’écriture', () => {
  const refs = [{ n: 1, doc: { id: 'd1', title: 'Réunion' }, i: 2, start: 65, text: 't' }];
  const html = renderAnswer('Répartition :\n| Lot | Responsable |\n|---|:---:|\n| CVC | BET fluides [R1] |\n| Élec | <b>Dupont</b> |\nFin.', refs);
  assert.match(html, /<div class="ans-table" tabindex="0" role="region" aria-label="Tableau"><table><thead><tr><th>Lot<\/th><th>Responsable<\/th><\/tr><\/thead><tbody><tr><td>CVC<\/td><td>BET fluides<span class="refs"> <button[^>]*class="src"[^>]*>1<\/button><\/span><\/td><\/tr>/);
  assert.match(html, /<td>&lt;b&gt;Dupont&lt;\/b&gt;<\/td>/, 'texte échappé dans les cellules');
  assert.match(html, /<\/table><\/div><p>Fin\.<\/p>$/);
  for (const partial of ['| Lot | Resp', '| Lot | Resp |\n| -', '| Lot | Resp |\n|---|---|\n| CV']) {
    const h = renderAnswer(partial, []);
    assert.match(h, /^<div class="ans-table"[^>]*><table>.*<\/table><\/div>$/, `tableau en cours d’écriture : ${h}`);
    assert.ok(!h.includes('<td>-</td>'), 'séparation incomplète non affichée comme une ligne');
  }
});

test('answerPlainText : texte à coller dans un mail, sans renvois ni symboles Markdown', () => {
  const t = '## Synthèse\nLe *planning* est **validé** [R1].\n- Scan 3D [R1, R2]\n  * export `IFC`\n2. Revit\n\n\n| Lot | Resp |\n|---|---|\n| CVC | **BET** [R2] |\n---\n> À confirmer';
  assert.equal(answerPlainText(t), 'Synthèse\nLe planning est validé.\n- Scan 3D\n  - export IFC\n2. Revit\n\nLot\tResp\nCVC\tBET\nÀ confirmer');
});

test('renderAnswer : une source reste collée au mot et à la ponctuation (pas de point seul en début de ligne)', () => {
  const refs = [{ n: 1, doc: { id: 'd1', title: 'Réunion' }, i: 2, start: 65, text: 't' }];
  assert.match(renderAnswer('Le scan est validé [R1].', refs), /validé<span class="refs"> <button[^>]*>1<\/button>\.<\/span><\/p>$/);
  assert.equal(renderAnswer('Rien ici [R9].', refs), '<p>Rien ici.</p>', 'source inconnue retirée sans laisser d’espace');
});

test('questions de suite : demandées aux IA en ligne, jamais pendant un quiz', () => {
  assert.ok(buildMessages('Quelles décisions ?', 'X', [], { contextInSystem: true, followUps: true }).at(-1).content.endsWith(FOLLOW_UPS));
  assert.ok(buildMessages('Quelles décisions ?', 'X', [], { followUps: true }).at(-1).content.endsWith(FOLLOW_UPS), 'aussi quand les extraits sont dans la question');
  assert.ok(!buildMessages('Quelles décisions ?', 'X', []).at(-1).content.includes('Suites'), 'pas demandées par défaut (modèles locaux)');
  assert.ok(!buildMessages('Questionne-moi sur ces réunions', 'X', [], { followUps: true }).at(-1).content.includes('Suites'), 'pas pendant un quiz');
});

test('questions de suite : séparées de la réponse, y compris pendant l’écriture', () => {
  assert.deepEqual(splitFollowUps('Le scan est validé [R1].\nSuites : Qui est responsable ? | « Pour quand ? » | Et le lot CVC ?'),
    { body: 'Le scan est validé [R1].', next: ['Qui est responsable ?', 'Pour quand ?', 'Et le lot CVC ?'] });
  assert.deepEqual(splitFollowUps('Réponse.\n\n**Suites :** Une | Deux | Trois | Quatre\n'), { body: 'Réponse.', next: ['Une', 'Deux', 'Trois'] }, 'gras et retour à la ligne final tolérés, 3 au plus');
  for (const partial of ['Réponse.\nS', 'Réponse.\nSuit', 'Réponse.\nSuites : Qui est']) assert.equal(splitFollowUps(partial).body, 'Réponse.', `ligne en cours d’écriture cachée : ${JSON.stringify(partial)}`);
  assert.deepEqual(splitFollowUps('Réponse.\nSinon, rien.'), { body: 'Réponse.\nSinon, rien.', next: [] }, 'une ligne ordinaire reste');
});
