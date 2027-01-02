# Transcripteur IA by RJB : consignes pour Claude

Fichier lu automatiquement au début de chaque conversation. Il est court exprès : seulement ce qui ne se devine pas en lisant le code.

## Le projet
- Appli web de transcription **100 % dans le navigateur**, publiée sur GitHub Pages : https://rafjtb.github.io/Transcripteur-IA/
- HTML, CSS et JS en modules ES, **sans étape de build**. `package.json` ne sert qu'aux tests.
- Point d'entrée : `index.html` → `js/boot.js` puis `js/app.js`. Interface découpée par thème dans `js/ui/`.
- **Deux interfaces**, au choix sur chaque appareil dans Paramètres → Interface (`js/ui/interface.js`, demande de Raf du 02/01/2027). **Simple** (`js/ui/phone-home.js`) : un seul écran, enregistrer et l'Assistant, rien d'autre ; d'office sur téléphone. **Complète** : tous les onglets ; d'office ailleurs. `js/boot.js` décide (classe `phone`) ; `isPhone()` veut dire « interface simple », `handheld()` « téléphone ou tablette ». Une nouveauté ne va pas dans l'interface simple, sauf demande. `micro.html` : non concerné.
- Bibliothèques copiées en local dans `js/vendor/` (un seul fichier par bibliothèque, fait avec esbuild ou copié tel quel du paquet npm), jamais chargées depuis un CDN. Chaque ajout est noté dans `js/vendor/LICENCES.md`, avec la commande qui l'a produit.

## Façon de travailler avec Raf
- Français, tutoiement, ton direct. Distinguer ce qui est vérifié de ce qui est supposé.
- Changement visuel notable : maquettes A / B / C dans la vraie appli **avant** d'intégrer. Écrire la lettre et le nom de chaque maquette sur l'image, et dire laquelle est conseillée.
- **Une branche et une PR par changement.** Le texte de la PR contient : problème, cause, changements, tests. Accord de Raf : Claude fusionne lui-même la PR dès que la CI GitHub est verte.
- Après chaque PR : envoyer des captures (et une courte vidéo si c'est animé), regardées soi-même avant de les envoyer.
- Textes de l'interface simples, sans jargon, au tutoiement. Pas de doublons (deux boutons pour la même chose).

## À chaque modification de fichier de l'appli
1. **Monter la version** (format `AAAA-MM-JJ-N`) partout à la fois : `sw.js` (commentaire), `index.html` (méta `app-version` et les 3 `?v=`), `js/boot.js` (liste `FILES`). Vérifier avec `grep -rn "<ancienne version>" sw.js index.html js/boot.js` : il ne doit plus rien rester.
2. **Nouveau module JS** : l'ajouter à la liste `APP_FILES` de `sw.js` **et** à la liste `FILES` de `js/boot.js` (des tests vérifient qu'aucun module n'y manque).
3. **Module ajouté, supprimé ou `import` modifié** : lancer `node tools/carte.mjs` pour mettre à jour la carte Obsidian (`carte/`). Un test vérifie qu'elle suit le code.

## Tests (en local : seulement ceux concernés ; la CI GitHub fait le passage complet)
```bash
npm run -s test:unit
npx playwright test tests/e2e/<fichier>.spec.js --reporter=line --trace off
```
- Le serveur des tests est lancé par `playwright.config.js`. Ne pas lancer `playwright install` : Chromium est déjà installé dans l'environnement cloud.
- Attendu : 0 violation axe-core (accessibilité), en thème clair et en thème sombre.
- Accord de Raf (22/12/2026, pour gagner du temps) : avant une PR, lancer en local tous les tests unitaires et les fichiers Playwright concernés, pas la suite complète (16 min). La CI GitHub la passe en entier (environ 7 min, sur 3 machines) ; ne fusionner que si son contrôle final `tests` est vert.
- Fichiers concernés : ceux de la page modifiée, `accessibility.spec` si l'affichage change, et ceux de **toute autre page qui utilise les mêmes classes CSS, identifiants ou fonctions**. Avant de créer une classe CSS, vérifier avec `grep` que son nom n'est pas déjà pris (la refonte de Paramètres a failli abîmer trois autres endroits de cette façon).
- Tests connus pour être instables (un échec isolé se relance avant d'être pris pour une régression), dans `tablet.spec` : « deux lueurs partent du côté opposé… », « verre liquide : changer d'onglet en plein mouvement… », « retour sur l'Accueil sans calcul superflu… », « aura : continue sans repartir de zéro… » et « Accueil : les animations de l'en-tête ne sollicitent pas le processeur… » (mesures de vitesse et de fluidité ; ces deux derniers échouent environ 1 fois sur 20 dans l'environnement cloud, même sur un code qui n'y touche pas).
- Un nouveau comportement s'accompagne d'un test Playwright dans `tests/e2e/`.

## Sécurité (non négociable)
- Politique de sécurité du site (CSP) stricte : `script-src 'self'`. Seul le `.wasm` du moteur de calcul de Transformers.js vient de jsDelivr, vérifié par son empreinte (`js/transformers-loader.js`). **Aucun script ni gestionnaire `onclick` ou `onerror` écrit dans le HTML**, y compris dans le HTML fabriqué par le JS, aucune importmap en ligne. Tout passe par des fichiers `.js`.
- Supabase : seule la clé *publishable* (publique) va dans le code. Ne jamais demander, accepter ni committer de clé `service_role` ou `sb_secret_`.
- Les clés API d'IA de l'utilisateur restent dans son navigateur et, s'il l'autorise, dans l'espace caché de son propre Google Drive (`js/key-vault.js`, choix de Raf du 28/12/2026). Nulle part ailleurs : ni Supabase, ni le dossier visible du Drive, ni le dépôt.
- Vie privée : traitement local d'abord, rien n'est envoyé sans l'accord de l'utilisateur.

## Pièges déjà rencontrés
- Le verre liquide WebGL (`js/ui/glass-gl.js`) se met en veille au repos. Toute boucle `requestAnimationFrame` permanente fait échouer le test « animations sans processeur » (`tablet.spec`). Seule exception : la sphère (`js/ui/sphere.js`), animée en permanence tant qu'on la voit (choix de Raf du 01/01/2027).
- La sphère est du métal liquide WebGL (`js/ui/metal.js`, gestes dans `js/ui/metal-touch.js` : toucher bref = enregistrer, tirer ou appui long = jouer). Sans vraie puce graphique, donc dans les tests, c'est la sphère de points 2D ; `metal.spec` force le métal.
- Effets visuels : respecter `prefers-reduced-motion`. Un effet adopté s'applique partout, pas sur un seul onglet.
- La CSP de `index.html` ne s'applique pas aux workers : la leur vient de `sw.js` (`WORKER_CSP` : code du site seulement, pas d'`eval`). Un worker qui utilise Transformers.js le charge par `TRANSFORMERS_URL` et attend `engineReady()` avant de charger un modèle (sinon le moteur échoue ; un test le vérifie). Mettre à jour Transformers.js : suivre `js/vendor/LICENCES.md` (versions et empreintes du moteur à reporter).
- `.nojekyll` (fichier vide) : ne pas le supprimer. Il évite que GitHub Pages passe le site dans Jekyll, inutile ici, et qui a déjà fait échouer une publication (panne 503 de GitHub). Après une fusion, vérifier que la version en ligne a bien changé.
