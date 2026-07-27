#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME="打工小助手"
APP_ID="com.akihito.workassistant"
ARCH_NAME="${1:-$(uname -m)}"
VENV_DIR="${PROJECT_ROOT}/.venv-macos"
DIST_DIR="${PROJECT_ROOT}/dist-macos/${ARCH_NAME}"
BUILD_DIR="${PROJECT_ROOT}/build-macos/${ARCH_NAME}"
STAGE_DIR="${BUILD_DIR}/dmg-stage"
DMG_PATH="${DIST_DIR}/${APP_NAME}-macOS-${ARCH_NAME}.dmg"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This script must be run on macOS." >&2
  exit 1
fi

python3 -m venv "${VENV_DIR}"
"${VENV_DIR}/bin/python" -m pip install --upgrade pip
"${VENV_DIR}/bin/python" -m pip install -r "${PROJECT_ROOT}/requirements.txt" pyinstaller

rm -rf "${DIST_DIR}" "${BUILD_DIR}"
mkdir -p "${DIST_DIR}" "${BUILD_DIR}/spec"

"${VENV_DIR}/bin/python" -m PyInstaller \
  --noconfirm \
  --clean \
  --onefile \
  --windowed \
  --name "${APP_NAME}" \
  --osx-bundle-identifier "${APP_ID}" \
  --add-data "${PROJECT_ROOT}/templates:templates" \
  --add-data "${PROJECT_ROOT}/static:static" \
  --collect-all webview \
  --distpath "${DIST_DIR}" \
  --workpath "${BUILD_DIR}/pyinstaller" \
  --specpath "${BUILD_DIR}/spec" \
  "${PROJECT_ROOT}/desktop_launcher.py"

APP_PATH="${DIST_DIR}/${APP_NAME}.app"
if [[ ! -d "${APP_PATH}" ]]; then
  echo "Application bundle was not created: ${APP_PATH}" >&2
  exit 1
fi

codesign --force --deep --sign - "${APP_PATH}"
codesign --verify --deep --strict --verbose=2 "${APP_PATH}"

mkdir -p "${STAGE_DIR}"
cp -R "${APP_PATH}" "${STAGE_DIR}/"
cp "${PROJECT_ROOT}/README-macOS.txt" "${STAGE_DIR}/使用说明.txt"
ln -s /Applications "${STAGE_DIR}/Applications"

hdiutil create \
  -volname "${APP_NAME}" \
  -srcfolder "${STAGE_DIR}" \
  -ov \
  -format UDZO \
  "${DMG_PATH}"

if find "${APP_PATH}" -type f -name "*.db" -print -quit | grep -q .; then
  echo "A database file was accidentally included in the app bundle." >&2
  exit 1
fi

echo "macOS package created: ${DMG_PATH}"
