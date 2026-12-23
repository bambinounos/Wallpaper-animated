#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_UUID="voxel-dock-fx@wallpaper-animated"
EXT_SRC="$REPO_DIR/$EXT_UUID"
BUILD_ZIP="$REPO_DIR/${EXT_UUID}.shell-extension.zip"

echo "[1/3] Compilando esquema GSettings de $EXT_UUID..."
glib-compile-schemas --strict "$EXT_SRC/schemas"

echo "[2/3] Empaquetando extensión nativa GNOME Shell 50..."
(
  cd "$EXT_SRC"
  python3 -c '
import os, zipfile
out = os.path.abspath("../voxel-dock-fx@wallpaper-animated.shell-extension.zip")
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk("."):
        for f in sorted(files):
            full = os.path.join(root, f)
            rel = os.path.relpath(full, ".")
            zf.write(full, rel)
print("Empaquetado:", out)
'
)

echo "[3/3] Instalando en ~/.local/share/gnome-shell/extensions/$EXT_UUID..."
gnome-extensions install --force "$BUILD_ZIP"
glib-compile-schemas --strict "$HOME/.local/share/gnome-shell/extensions/$EXT_UUID/schemas"

echo "Listo. Extensión instalada correctamente."
