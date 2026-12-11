# Bibliothèques copiées dans ce dossier

Les quatre premières servent uniquement à recadrer une photo de logo quand le navigateur brouille les images d'un canevas, ce que font Firefox et Brave avec leur protection anti-pistage. Ce sont les versions ESM servies par jsDelivr, et les imports entre elles ont été rendus relatifs.

`liquidglass.js` dessine le verre liquide (WebGL) de la pastille du menu. C'est LiquidGlass et html-to-image réunis en un seul fichier avec esbuild (`esbuild node_modules/@ybouane/liquidglass/dist/index.js --bundle --format=esm --minify`).

| Fichier | Paquet | Licence | Source |
|---|---|---|---|
| `jpeg-js.js` | jpeg-js 0.4.4 | BSD-3-Clause | https://github.com/jpeg-js/jpeg-js |
| `fast-png.js` | fast-png 6.2.0 | MIT | https://github.com/image-js/fast-png |
| `iobuffer.js` | iobuffer 5.3.2 | MIT | https://github.com/image-js/iobuffer |
| `pako.js` | pako 2.1.0 | MIT et Zlib | https://github.com/nodeca/pako |
| `liquidglass.js` | @ybouane/liquidglass 1.0.3 + html-to-image 1.11.13 | MIT | https://github.com/ybouane/liquidglass · https://github.com/bubkoo/html-to-image |
