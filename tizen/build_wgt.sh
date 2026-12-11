#!/bin/bash
# Compila la app y arma BLUEnet-TV.wgt firmado con el perfil de Samsung "BLUEnet" (ver samsung_cert.py).
# Uso: ./build_wgt.sh [perfil]
set -e
cd "$(dirname "$0")"
PROFILE="${1:-BLUEnet}"
TIZEN=~/tools/tizen-studio/tools/ide/bin/tizen
npm run -s build
OUT=.buildResult
rm -rf "$OUT"
cp -r app "$OUT"
"$TIZEN" package -t wgt -s "$PROFILE" -- "$OUT" | grep -iE "warn|error|location" || true
mv "$OUT"/*.wgt BLUEnet-TV.wgt
rm -rf "$OUT"
echo "Listo: $(pwd)/BLUEnet-TV.wgt"
