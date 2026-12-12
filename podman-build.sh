#!/usr/bin/env bash
#
# Build the Souzi Android app inside Podman.
#
# Nothing Android-related is installed on the host. The Gradle build runs in
# the container built from Dockerfile.android.
#
# Usage:
#   ./podman-build.sh build-image     Build the toolchain image (first time)
#   ./podman-build.sh build-apk       Build the debug APK
#   ./podman-build.sh build-release   Build the release APK (unsigned unless
#                                     KEYSTORE_* env vars are set)
#   ./podman-build.sh clean           Remove Gradle build output
#   ./podman-build.sh shell           Open a shell in the build container
#
# Any arguments after the command are passed through to Gradle, for example:
#   ./podman-build.sh build-apk --stacktrace

set -euo pipefail

readonly IMAGE="souzi-android:37"
readonly GRADLE_VOLUME="souzi-gradle-cache"
readonly ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly DOCKERFILE="${ROOT_DIR}/Dockerfile.android"

# android/local.properties holds a host-specific sdk.dir. The container needs
# its own, so a generated file is mounted over it rather than written to disk.
TMP_DIR=""
cleanup() {
  if [[ -n "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}"
  fi
}
trap cleanup EXIT

usage() {
  sed -n '3,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

require_image() {
  if ! podman image exists "${IMAGE}"; then
    echo "error: image ${IMAGE} is missing. Run: $0 build-image" >&2
    exit 1
  fi
}

sync_web() {
  echo "==> Building web assets"
  ( cd "${ROOT_DIR}" && pnpm build )

  echo "==> Syncing Capacitor"
  ( cd "${ROOT_DIR}" && pnpm exec cap sync android )
}

run_gradle() {
  require_image
  sync_web

  TMP_DIR="$(mktemp -d)"
  printf 'sdk.dir=%s\n' "/opt/android-sdk" > "${TMP_DIR}/local.properties"

  # --userns=keep-id keeps build output owned by the developer, not root.
  podman run --rm \
    --userns=keep-id \
    -v "${ROOT_DIR}:/workspace:Z" \
    -v "${TMP_DIR}/local.properties:/workspace/android/local.properties:Z" \
    -v "${GRADLE_VOLUME}:/home/builder/.gradle:Z" \
    -w /workspace/android \
    -e ANDROID_HOME=/opt/android-sdk \
    -e ANDROID_SDK_ROOT=/opt/android-sdk \
    "${IMAGE}" \
    ./gradlew --no-daemon "$@"
}

command="${1:-}"
[[ $# -gt 0 ]] && shift

case "${command}" in
  build-image)
    podman build -t "${IMAGE}" -f "${DOCKERFILE}" "${ROOT_DIR}"
    ;;

  build-apk)
    run_gradle assembleDebug "$@"
    echo "APK: android/app/build/outputs/apk/debug/app-debug.apk"
    ;;

  build-release)
    run_gradle assembleRelease "$@"
    echo "APK: android/app/build/outputs/apk/release/app-release-unsigned.apk"
    ;;

  clean)
    rm -rf \
      "${ROOT_DIR}/android/build" \
      "${ROOT_DIR}/android/app/build" \
      "${ROOT_DIR}/android/.gradle" \
      "${ROOT_DIR}/android/.kotlin"
    echo "Removed Gradle build output."
    ;;

  shell)
    require_image
    TMP_DIR="$(mktemp -d)"
    printf 'sdk.dir=%s\n' "/opt/android-sdk" > "${TMP_DIR}/local.properties"
    podman run --rm -it \
      --userns=keep-id \
      -v "${ROOT_DIR}:/workspace:Z" \
      -v "${TMP_DIR}/local.properties:/workspace/android/local.properties:Z" \
      -v "${GRADLE_VOLUME}:/home/builder/.gradle:Z" \
      -w /workspace/android \
      "${IMAGE}" \
      bash
    ;;

  ""|-h|--help|help)
    usage 0
    ;;

  *)
    echo "error: unknown command '${command}'" >&2
    echo >&2
    usage 1
    ;;
esac
