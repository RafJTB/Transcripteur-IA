<!-- Note générée par node tools/carte.mjs : ne pas modifier à la main. -->

Worker « Qui parle ? » : repère les voix (pyannote-segmentation-3.0) puis calcule l'empreinte de chaque voix (WeSpeaker ResNet34). ~33 Mo, rangés dans l'appli (models/) : pris sur le site, jamais sur Hugging Face (qui peut être bloqué par le réseau), puis gardés dans le cache du navigateur.

Fichier : `js/speaker-worker.js` (130 lignes)

## Utilise
- [[config]]
- [[phone-track]]
