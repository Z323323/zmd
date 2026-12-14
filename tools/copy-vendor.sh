#!/bin/sh
# Copia in web/vendor le risorse caricate a parte: stile e font di KaTeX,
# Mermaid (5 MB, caricato solo quando un documento contiene un diagramma).
set -e
cd "$(dirname "$0")/.."
rm -rf web/vendor
mkdir -p web/vendor/katex/fonts
cp node_modules/katex/dist/katex.min.css web/vendor/katex/
cp node_modules/katex/dist/fonts/*.woff2 web/vendor/katex/fonts/
cp node_modules/mermaid/dist/mermaid.min.js web/vendor/
