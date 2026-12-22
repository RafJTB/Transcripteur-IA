# Bibliothèques copiées dans ce dossier

Les quatre premières servent uniquement à recadrer une photo de logo quand le navigateur brouille les images d'un canevas, ce que font Firefox et Brave avec leur protection anti-pistage. Ce sont les versions ESM servies par jsDelivr, et les imports entre elles ont été rendus relatifs.

`liquidglass.js` dessine le verre liquide (WebGL) de la pastille du menu. C'est LiquidGlass et html-to-image réunis en un seul fichier avec esbuild (`esbuild node_modules/@ybouane/liquidglass/dist/index.js --bundle --format=esm --minify`).

`supabase.js` (espaces partagés), `docx.js` (compte rendu Word) et `anthropic-sdk.js` (assistant avec Claude) étaient chargées depuis jsDelivr. Elles sont copiées ici pour qu'aucun script ne vienne d'un autre serveur : un jsDelivr piraté ne peut plus lire les clés API rangées dans le navigateur. Elles ne sont chargées qu'au moment où on s'en sert. Chacune est un seul fichier produit par esbuild 0.25.12 à partir du paquet npm, avec ses dépendances. Les textes de leurs licences sont dans `LICENCES-textes.txt`.

Pour les refaire (dans un dossier de travail, hors du dépôt) :

```bash
npm install @supabase/supabase-js@2.118.0 docx@9.15.2 @anthropic-ai/sdk@1.5.0 esbuild@0.25.12
```

```bash
E="npx esbuild --bundle --format=esm --minify --platform=browser --target=es2022 --legal-comments=inline"
echo "export * from '@supabase/supabase-js';" | $E --banner:js="/*! @supabase/supabase-js 2.118.0 (MIT), voir LICENCES.md */" --outfile=supabase.js
echo "export * from 'docx';" | $E --banner:js="/*! docx 9.15.2 (MIT), voir LICENCES.md */" --outfile=docx.js
echo "export * from '@anthropic-ai/sdk'; export { default } from '@anthropic-ai/sdk';" | $E --banner:js="/*! @anthropic-ai/sdk 1.5.0 (Apache-2.0), voir LICENCES.md */" --outfile=anthropic-sdk.js
```

Deux compilations donnent des fichiers identiques : on peut vérifier qu'un fichier du dépôt n'a pas été modifié à la main.

`transformers.js` (IA locale : transcription, voix, traduction, assistant) est le fichier `dist/transformers.min.js` du paquet npm, déjà fait d'un seul fichier par Hugging Face : il est copié tel quel, avec une ligne d'en-tête en plus. Il contient la partie JS d'onnxruntime-web, le moteur de calcul. `ort-wasm-simd-threaded.asyncify.js` et `ort-wasm-simd-threaded.js` sont les deux fichiers `.mjs` d'onnxruntime-web qui chargent le `.wasm` du moteur (le second sert aux Safari d'avant la version 26 sans WebGPU, comme le choisit Transformers.js). Ils sont chargés par `js/transformers-loader.js`.

Les fichiers `.wasm` du moteur (27 Mo et 14 Mo) ne sont pas dans le dépôt : ils viennent de jsDelivr, et `js/transformers-loader.js` refuse tout fichier dont l'empreinte SHA-256 n'est pas celle du paquet npm. Pour mettre à jour Transformers.js, il faut donc refaire ces trois fichiers et reporter dans `js/transformers-loader.js` la version d'onnxruntime-web (`ORT_VERSION`) et les empreintes des deux `.wasm` (`ORT_WASM`). Un test vérifie que tout concorde.

Pour les refaire (dans un dossier de travail, hors du dépôt) :

```bash
npm pack @huggingface/transformers@4.3.2 onnxruntime-web@1.31.0-dev.20260914-8d85527a0
```

```bash
mkdir transformers ort
tar xzf huggingface-transformers-4.3.2.tgz -C transformers --strip-components=1
tar xzf onnxruntime-web-1.31.0-dev.20260914-8d85527a0.tgz -C ort --strip-components=1
O=1.31.0-dev.20260914-8d85527a0
(echo "/*! @huggingface/transformers 4.3.2 (Apache-2.0), avec onnxruntime-web $O (MIT), voir LICENCES.md */"; cat transformers/dist/transformers.min.js) > transformers.js
for n in ort-wasm-simd-threaded.asyncify ort-wasm-simd-threaded; do (echo "/*! onnxruntime-web $O (MIT), moteur pour $n.wasm, voir LICENCES.md */"; cat ort/dist/$n.mjs) > $n.js; done
sha256sum ort/dist/*.wasm
```

Empreintes SHA-256 des fichiers d'origine (identiques sur npm et sur jsDelivr, vérifié le 13/12/2026) :

| Fichier du paquet | SHA-256 |
|---|---|
| `transformers/dist/transformers.min.js` | `8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb` |
| `ort/dist/ort-wasm-simd-threaded.asyncify.mjs` | `0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611` |
| `ort/dist/ort-wasm-simd-threaded.mjs` | `c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f` |
| `ort/dist/ort-wasm-simd-threaded.asyncify.wasm` (jsDelivr) | `49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082` |
| `ort/dist/ort-wasm-simd-threaded.wasm` (jsDelivr) | `06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3` |

| Fichier | Paquet | Licence | Source |
|---|---|---|---|
| `jpeg-js.js` | jpeg-js 0.4.4 | BSD-3-Clause | https://github.com/jpeg-js/jpeg-js |
| `fast-png.js` | fast-png 6.2.0 | MIT | https://github.com/image-js/fast-png |
| `iobuffer.js` | iobuffer 5.3.2 | MIT | https://github.com/image-js/iobuffer |
| `pako.js` | pako 2.1.0 | MIT et Zlib | https://github.com/nodeca/pako |
| `liquidglass.js` | @ybouane/liquidglass 1.0.3 + html-to-image 1.11.13 | MIT | https://github.com/ybouane/liquidglass · https://github.com/bubkoo/html-to-image |
| `supabase.js` | @supabase/supabase-js 2.118.0, avec auth-js, functions-js, postgrest-js, realtime-js, storage-js 2.118.0, @supabase/phoenix 0.4.5, iceberg-js 0.8.1, tslib 2.8.1 | MIT (tslib : 0BSD) | https://github.com/supabase/supabase-js |
| `qrcode.js` | qrcode-generator 2.0.4, copié tel quel (`npm pack qrcode-generator@2.0.4`, fichier `dist/qrcode.mjs`) | MIT | https://github.com/kazuhikoarase/qrcode-generator |
| `docx.js` | docx 9.15.2 | MIT | https://github.com/dolanmiu/docx |
| `anthropic-sdk.js` | @anthropic-ai/sdk 1.5.0, avec @opentelemetry/api 1.10.0, standardwebhooks 1.4.2 | Apache-2.0 (standardwebhooks : MIT) | https://github.com/anthropics/anthropic-sdk-typescript |
| `transformers.js` | @huggingface/transformers 4.3.2, avec @huggingface/jinja 0.5.10, @huggingface/tokenizers 0.2.0, onnxruntime-common 1.30.0, onnxruntime-web 1.31.0-dev.20260914-8d85527a0 | Apache-2.0 (jinja et onnxruntime : MIT) | https://github.com/huggingface/transformers.js |
| `ort-wasm-simd-threaded.asyncify.js`, `ort-wasm-simd-threaded.js` | onnxruntime-web 1.31.0-dev.20260914-8d85527a0 | MIT | https://github.com/microsoft/onnxruntime |
| `helvetica-widths.js` | pdfkit 0.21.0 (mesures des polices Adobe Helvetica et Helvetica-Bold) | MIT ; mesures Adobe, mention de copyright gardée | https://github.com/foliojs/pdfkit |

## Largeurs des lettres du PDF

`helvetica-widths.js` donne la largeur de chaque lettre d'Helvetica et d'Helvetica-Bold, deux des polices standard du PDF (tout lecteur de PDF les a, le fichier n'en embarque aucune). `js/pdf.js` s'en sert pour couper les lignes du PDF de l'onglet PDF au bon endroit. Ce sont les mesures d'Adobe (fichiers AFM des 14 polices standard, mention de copyright d'Adobe gardée en tête du fichier), lues dans le paquet npm pdfkit et rangées dans l'ordre de l'encodage WinAnsi par `tools/pdf-fonts.mjs`. Ce n'est pas du code de pdfkit : seulement 2 × 256 nombres.

Pour le refaire (dans un dossier de travail, hors du dépôt ; deux passages donnent le même fichier) :

```bash
npm pack pdfkit@0.21.0
```

```bash
mkdir pdfkit && tar xzf pdfkit-0.21.0.tgz -C pdfkit
node <dépôt>/tools/pdf-fonts.mjs pdfkit/package
```

SHA-256 de `pdfkit-0.21.0.tgz` : `3af3c0dc28b1da1efbaf99f54a672e5b1d86163a479807faf9226aed9f839f81` ; de `helvetica-widths.js` : `5fdfd4e795dd511922819e2475c838e5271c92772558bf8c0191d71aa9b49e4d`

## Police du chrono (hors de ce dossier)

`assets/fonts/sora-300.woff2` est la police Sora (graisse 300, caractères latins), utilisée par les chronos de l'enregistrement. C'est le fichier `files/sora-latin-300-normal.woff2` du paquet npm `@fontsource/sora` 5.3.1, copié tel quel. Licence SIL Open Font License 1.1, texte complet dans `assets/fonts/sora-OFL.txt`. Source : https://github.com/sora-xor/sora-font

```bash
npm pack @fontsource/sora@5.3.1
```

```bash
tar xzf fontsource-sora-5.3.1.tgz
cp package/files/sora-latin-300-normal.woff2 sora-300.woff2
cp package/LICENSE sora-OFL.txt
```

SHA-256 de `sora-300.woff2` : `3d1bb919fb7e9ff994c9d0792a3a12713869d88f6e9ec3df9209330f2f96a80e`

## Modèle Whisper Base (hors de ce dossier)

`models/onnx-community/whisper-base/` contient Whisper Base converti pour Transformers.js (version q8 pour le processeur), copié tel quel depuis Hugging Face pour marcher sur un réseau qui bloque Hugging Face. Dépôt `onnx-community/whisper-base`, révision `27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c`, d'après `openai/whisper-base`. Licence Apache 2.0. Source : https://huggingface.co/onnx-community/whisper-base

```bash
R=https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c
D=models/onnx-community/whisper-base
for f in config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json onnx/encoder_model_quantized.onnx onnx/decoder_model_merged_quantized.onnx; do curl -sSfL --create-dirs -o $D/$f $R/$f; done
```

SHA-256 (identiques à ceux publiés par Hugging Face) de `encoder_model_quantized.onnx` : `5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46` ; de `decoder_model_merged_quantized.onnx` : `fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b`

## Modèles Cohere (téléchargés, pas rangés dans l'appli)

Conversion ONNX `ryusei-46/cohere-transcribe-2-nano-ONNX` (faite par un tiers, licence Apache 2.0) de `CohereLabs/cohere-transcribe-2.0-nano` (Cohere, licence Apache 2.0). Révision figée dans `js/cohere-engine.js` (`COHERE_REPOS`) : `6166e6d4a54f07f5d8a3524961d9edbc5cfc8502`. « Précision max » : `ryusei-46/cohere-transcribe-2-ONNX` (même auteur, même licence), conversion de `CohereLabs/cohere-transcribe-2.0`, révision `e801bb77ee513e893d351fc9690a3dc60a892dfe`. Les fichiers ONNX ne contiennent que des calculs, exécutés dans le bac à sable du navigateur. La préparation du son et le calcul des horaires suivent la méthode du code officiel (`processing_cohere_asr_v2.py`, Transformers, Apache 2.0), réécrite en JavaScript.

## Modèles de Qui parle ? et de traduction de l'anglais (hors de ce dossier)

Copiés tels quels depuis Hugging Face dans `models/`, pour marcher sur un réseau qui bloque Hugging Face.

- `models/onnx-community/pyannote-segmentation-3.0/` : repère qui parle quand. Dépôt `onnx-community/pyannote-segmentation-3.0`, révision `733a93b6473d019a773298e08cefa686894b1854`, d'après `pyannote/segmentation-3.0`. Licence MIT. Source : https://huggingface.co/onnx-community/pyannote-segmentation-3.0
- `models/onnx-community/wespeaker-voxceleb-resnet34-LM/` : empreinte de chaque voix. Dépôt `onnx-community/wespeaker-voxceleb-resnet34-LM`, révision `6a61a1833ff2583aabeba044f5c8221f00b67ceb`, d'après `pyannote/wespeaker-voxceleb-resnet34-LM` (WeSpeaker). Licence CC BY 4.0 : modèle de l'équipe WeSpeaker, entraîné sur VoxCeleb, converti en ONNX par onnx-community, non modifié.
- `models/Xenova/opus-mt-en-fr/` : traduction anglais → français (version q8). Dépôt `Xenova/opus-mt-en-fr`, révision `28726206f80896b90035bd99cccd5cc1e151f916`, d'après `Helsinki-NLP/opus-mt-en-fr` (OPUS-MT, Université d'Helsinki). Licence Apache 2.0 (celle du modèle d'origine) : converti en ONNX par Xenova, non modifié.

```bash
get() { repo=$1; rev=$2; shift 2; for f in "$@"; do curl -sSfL --create-dirs -o "models/$repo/$f" "https://huggingface.co/$repo/resolve/$rev/$f"; done; }
get onnx-community/pyannote-segmentation-3.0 733a93b6473d019a773298e08cefa686894b1854 config.json preprocessor_config.json onnx/model.onnx
get onnx-community/wespeaker-voxceleb-resnet34-LM 6a61a1833ff2583aabeba044f5c8221f00b67ceb config.json preprocessor_config.json onnx/model.onnx
get Xenova/opus-mt-en-fr 28726206f80896b90035bd99cccd5cc1e151f916 config.json generation_config.json tokenizer.json tokenizer_config.json onnx/encoder_model_quantized.onnx onnx/decoder_model_merged_quantized.onnx
```

SHA-256 (identiques à ceux publiés par Hugging Face) :
- pyannote `onnx/model.onnx` : `057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25`
- WeSpeaker `onnx/model.onnx` : `3955447b0499dc9e0a4541a895df08b03c69098eba4e56c02b5603e9f7f4fcbb`
- Opus-MT `onnx/encoder_model_quantized.onnx` : `0a81bdba62f53223740a8c6c6f58e716eba8ea1f92dfa569caf27ed5e3b6a0f7`
- Opus-MT `onnx/decoder_model_merged_quantized.onnx` : `333b244bce16023df04541c8cf9fd60aec9b0569da393c4b831d561897b0bda8`
