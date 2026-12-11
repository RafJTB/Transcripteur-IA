<!-- Note générée par node tools/carte.mjs : ne pas modifier à la main. -->

Une note par module JavaScript de l'appli. Chaque lien `[[...]]` correspond à un module que le fichier utilise.
Ouvre la vue graphique (`Ctrl + G`) pour voir l'architecture.

## Points d'entrée
- [[boot]] : chargé en premier par `index.html` (version, mode hors connexion).
- [[app]] : démarre l'interface.

## Les trois familles
- `moteur/` : la logique (audio, transcription, IA, stockage, export).
- `interface/` : ce qu'on voit à l'écran, découpé par thème.
- `bibliotheques/` : le code externe copié dans `js/vendor/`.

## Mettre à jour
Ces notes sont produites par `node tools/carte.mjs`. Un test vérifie qu'elles suivent le code.
