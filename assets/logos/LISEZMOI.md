# Logos des IA

Le vrai logo de chaque IA, en icône carrée de 96 × 96 (les coins sont arrondis par le CSS). Il sert sur les cartes de la page Modèles, et en petit dans « Brancher une IA » (assistant), le choix du moteur de transcription et la comparaison des moteurs (`aiMark` dans `js/ui/core.js`). Ces logos sont des marques de leurs propriétaires ; ils servent ici seulement à désigner le service que l'on choisit.

| Fichier | IA | Dessin d'origine |
|---|---|---|
| `openai.svg` | ChatGPT, et Whisper (modèles de l'appareil) | OpenAI, tiré de `@lobehub/icons-static-svg` 1.107.0 (MIT), `icons/openai.svg`, en noir sur fond blanc |
| `gemini.svg` | Gemini | Google, tiré de `@lobehub/icons-static-svg` 1.107.0 (MIT), `icons/gemini-color.svg`, sur fond blanc |
| `claude.svg` | Claude | Anthropic, tiré de `@lobehub/icons-static-svg` 1.107.0 (MIT), `icons/claude-color.svg`, sur fond blanc |
| `cohere.svg` | Cohere (modèle de l'appareil) | Cohere, tiré de `@lobehub/icons-static-svg` 1.107.0 (MIT), `icons/cohere-color.svg`, sur fond blanc |
| `mistral.svg` | Mistral (assistant), et Voxtral (modèle de l'appareil) | Mistral AI, tiré de `@lobehub/icons-static-svg` 1.107.0 (MIT), `icons/mistral-color.svg`, sur fond blanc |
| `microsoft.svg` | Microsoft (MAI-Transcribe) | Microsoft, tiré de `@lobehub/icons-static-svg` 1.107.0 (MIT), `icons/microsoft-color.svg`, sur fond blanc |
| `groq.svg` | Groq | icône officielle du site groq.com (`favicon.svg`) : éclair blanc sur carré orange `#F43E01` |
| `elevenlabs.svg` | ElevenLabs | icône officielle du site elevenlabs.io (`icon.svg`) : deux barres noires sur carré blanc |
| `gladia.svg` | Gladia | icône officielle du site gladia.io (`favicon.svg`) : dessin blanc sur carré `#0C0C0C` |

Pour refaire les six premiers : `npm pack @lobehub/icons-static-svg@1.107.0`, puis reprendre le contenu du `<svg>` (dessin de 24 × 24), centré et agrandi dans un carré blanc de 96 (`translate(20 20) scale(2.333)` pour OpenAI, Cohere, Mistral et Microsoft, `translate(19 19) scale(2.417)` pour Gemini et Claude). Pour les trois autres : reprendre les tracés de l'icône du site, sans le cadre arrondi ni le `clipPath`, et les mettre à l'échelle du carré de 96.

Une couleur par logo colore la carte du centre (`LOGO_COLOR` dans `js/ui/pages.js`) ; les logos noir et blanc donnent une carte neutre.
