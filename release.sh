#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v gh >/dev/null 2>&1; then
  echo "Erro: GitHub CLI (gh) não está instalado ou não está no PATH." >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "Erro: GitHub CLI não autenticado. Execute 'gh auth login' primeiro." >&2
  exit 1
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  echo "Erro: Remote 'origin' não configurado. Execute 'gh repo create luminaraw --public --source=. --remote=origin --push'." >&2
  exit 1
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -d "$HOME/Android/Sdk" ]; then
  export ANDROID_HOME="$HOME/Android/Sdk"
fi

VERSION=$(npm version patch --no-git-tag-version | tail -n 1 | tr -d '[:space:]')
VERSION_NUM="${VERSION#v}"

node -e '
const fs = require("fs");
const gradlePath = "android/app/build.gradle";
let content = fs.readFileSync(gradlePath, "utf8");
const verName = process.argv[1];
content = content.replace(/versionCode\s+(\d+)/, (_, code) => `versionCode ${Number(code) + 1}`);
content = content.replace(/versionName\s+"[^"]*"/, `versionName "${verName}"`);
fs.writeFileSync(gradlePath, content, "utf8");
' "${VERSION_NUM}"

npm run build
npx cap sync android
(cd android && ./gradlew assembleDebug)

mkdir -p releases
APK_SOURCE="android/app/build/outputs/apk/debug/app-debug.apk"
APK_DEST="releases/LuminaRaw-${VERSION}.apk"
cp "${APK_SOURCE}" "${APK_DEST}"

git add -A
git commit -m "chore(release): ${VERSION}"
git tag "${VERSION}"
git push -u origin main --tags

gh release create "${VERSION}" "${APK_DEST}" \
  --title "LuminaRaw ${VERSION}" \
  --generate-notes

echo "Release ${VERSION} publicada com sucesso: ${APK_DEST}"
