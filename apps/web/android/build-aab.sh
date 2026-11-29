#!/usr/bin/env bash
# Compila o AAB assinado para a Google Play (com.cassfrei.vitafamily).
#
# Uma vez, antes de usar:
#   sudo apt install openjdk-21-jdk sdkmanager
#   mkdir -p "$HOME/Android/Sdk"
#   ANDROID_HOME="$HOME/Android/Sdk" sdkmanager --licenses   # termos: https://developer.android.com/studio/terms
#   ANDROID_HOME="$HOME/Android/Sdk" sdkmanager "platform-tools" "platforms;android-36" "build-tools;35.0.0"
# (o sdkmanager do Debian ignora --sdk_root e, sem ANDROID_HOME, tenta escrever em /opt/android-sdk)
#   mkdir -p "$HOME/keystores"
#   keytool -genkeypair -v -keystore "$HOME/keystores/vitafamily-upload.jks" -alias upload \
#     -keyalg RSA -keysize 4096 -validity 10000
# Guarde a chave e a palavra-passe em local seguro, fora do repositório.
#
# Cada nova versão enviada à Play tem de subir o versionCode em app/build.gradle.
set -euo pipefail

web_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
keystore="${VITA_KEYSTORE:-$HOME/keystores/vitafamily-upload.jks}"

fail() { echo "Erro: $*" >&2; exit 1; }
command -v javac >/dev/null || fail "falta o JDK 21 (ver os passos no início deste ficheiro)."
javac -version 2>&1 | grep -q '^javac 21' || fail "o JDK ativo não é o 21."
[ -d "$ANDROID_HOME/platforms/android-36" ] || fail "falta o Android SDK 36 em $ANDROID_HOME."
[ -f "$keystore" ] || fail "não existe a chave de envio em $keystore."

if [ -z "${VITA_KEYSTORE_PASSWORD:-}" ]; then
  read -rsp "Palavra-passe da chave de envio: " VITA_KEYSTORE_PASSWORD
  echo
fi
[ -n "$VITA_KEYSTORE_PASSWORD" ] || fail "palavra-passe vazia."

cd "$web_dir"
npm run build
npx cap sync android

cd android
VITA_KEYSTORE="$keystore" VITA_KEYSTORE_PASSWORD="$VITA_KEYSTORE_PASSWORD" sh ./gradlew --no-daemon bundleRelease

echo "AAB: $web_dir/android/app/build/outputs/bundle/release/app-release.aab"
