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

| Fichier | Paquet | Licence | Source |
|---|---|---|---|
| `jpeg-js.js` | jpeg-js 0.4.4 | BSD-3-Clause | https://github.com/jpeg-js/jpeg-js |
| `fast-png.js` | fast-png 6.2.0 | MIT | https://github.com/image-js/fast-png |
| `iobuffer.js` | iobuffer 5.3.2 | MIT | https://github.com/image-js/iobuffer |
| `pako.js` | pako 2.1.0 | MIT et Zlib | https://github.com/nodeca/pako |
| `liquidglass.js` | @ybouane/liquidglass 1.0.3 + html-to-image 1.11.13 | MIT | https://github.com/ybouane/liquidglass · https://github.com/bubkoo/html-to-image |
| `supabase.js` | @supabase/supabase-js 2.118.0, avec auth-js, functions-js, postgrest-js, realtime-js, storage-js 2.118.0, @supabase/phoenix 0.4.5, iceberg-js 0.8.1, tslib 2.8.1 | MIT (tslib : 0BSD) | https://github.com/supabase/supabase-js |
| `docx.js` | docx 9.15.2 | MIT | https://github.com/dolanmiu/docx |
| `anthropic-sdk.js` | @anthropic-ai/sdk 1.5.0, avec @opentelemetry/api 1.10.0, standardwebhooks 1.4.2 | Apache-2.0 (standardwebhooks : MIT) | https://github.com/anthropics/anthropic-sdk-typescript |
