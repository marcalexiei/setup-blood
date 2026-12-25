#!/usr/bin/env bash
# Installs Blood $REQUESTED_VERSION, or the manifest's `toolchain` pin, into the tool cache, checked against its release's attestation.
set -euo pipefail

repo=anomalyco/blood
action="$(dirname "${BASH_SOURCE[0]}")"

fail() {
  echo "::error::$1"
  exit 1
}

# A stalled transfer aborts, which --retry retries, rather than hanging the job.
http_get() { curl -fsSL --retry 3 --connect-timeout 10 --speed-limit 1024 --speed-time 30 "$@"; }

version="${REQUESTED_VERSION#v}"
if [ -z "$version" ]; then
  manifest=''
  # The manifest Blood itself reads a pin from.
  for name in workspace.blood package.blood; do
    if [ -f "$WORKING_DIRECTORY/$name" ]; then
      manifest="$WORKING_DIRECTORY/$name"
      break
    fi
  done
  [ -n "$manifest" ] || fail "Set version, or run actions/checkout first: $WORKING_DIRECTORY has no workspace.blood or package.blood."
  pins="$(awk -f "$action/pins.awk" "$manifest")"
  case "$(grep -c . <<< "$pins" || true)" in
    0) fail "Set version, or pin one in $manifest with toolchain: \"X.Y.Z\"." ;;
    1) version="$pins" ;;
    *) fail "$manifest pins toolchain more than once." ;;
  esac
fi
if ! [[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  fail "Set version to an exact Blood version such as 0.0.19 (got: '$version')."
fi

ext=tar.gz exe=blood store=std-store
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) host=linux-x86_64 arch=x64 ;;
  Linux-ARM64) host=linux-arm64 arch=arm64 ;;
  macOS-ARM64) host=macos-arm64 arch=arm64 ;;
  Windows-X64)
    host=windows-x86_64 arch=x64
    ext=zip exe=bin/blood.exe store=share/blood/std-store
    # Forward slashes work in both Git Bash and native programs.
    RUNNER_TEMP="$(cygpath -m "$RUNNER_TEMP")"
    RUNNER_TOOL_CACHE="$(cygpath -m "$RUNNER_TOOL_CACHE")"
    ;;
  *) fail "Blood publishes no build for $RUNNER_OS $RUNNER_ARCH, only for Linux x64 and arm64, macOS arm64, and Windows x64." ;;
esac

dir="$RUNNER_TOOL_CACHE/blood/$version/$arch"
tmp=''
stage=''
cleanup() {
  [ -z "$tmp" ] || rm -rf "$tmp"
  [ -z "$stage" ] || { chmod -R u+w "$stage" && rm -rf "$stage"; }
}
trap cleanup EXIT
if [ ! -f "$dir.complete" ]; then
  command -v gh > /dev/null || fail "gh is needed to check the download: install the GitHub CLI on this runner."
  file="blood-$version-$host.$ext"
  tmp="$(mktemp -d "$RUNNER_TEMP/blood.XXXXXX")"
  http_get -o "$tmp/$file" "https://github.com/$repo/releases/download/v$version/$file" \
    || fail "Could not download $file: Blood $version may not exist, or have no $host build."

  # GitHub signs the digest of every asset of an immutable release.
  gh release verify-asset "v$version" "$tmp/$file" --repo "$repo" \
    || fail "$file does not match the signed attestation of the v$version release of $repo."

  mkdir -p "$RUNNER_TOOL_CACHE/blood"
  # On the tool cache's volume, so the move into place is a rename.
  stage="$(mktemp -d "$RUNNER_TOOL_CACHE/blood/.stage.XXXXXX")"
  # Both keep file times: Blood trusts its bundled std-store by them.
  if [ "$ext" = zip ]; then
    pwsh -NoProfile -File "$action/unzip.ps1" "$tmp/$file" "$stage" || fail "Could not unpack $file."
  else
    # Only files and folders under the install: a link or a `..` could write outside it.
    tar -tzf "$tmp/$file" > "$tmp/names" || fail "$file is not a gzipped tarball."
    if grep -qE '^/|(^|/)\.\.(/|$)' "$tmp/names"; then fail "$file holds a path outside its folder."; fi
    tar -tvzf "$tmp/$file" > "$tmp/entries"
    if grep -qv '^[-d]' "$tmp/entries"; then fail "$file holds an entry that is neither a file nor a folder."; fi
    tar -xzf "$tmp/$file" -C "$stage"
  fi
  if [ ! -f "$stage/$exe" ] || [ ! -x "$stage/$exe" ] || [ ! -s "$stage/$store/sysroot.k2" ]; then
    fail "$file holds no blood executable and std-store."
  fi
  # Blood's release docs ask for a read-only std-store.
  chmod -R a-w "$stage/$store"
  chmod 755 "$stage"

  # Left by an install that failed before its marker.
  if [ -e "$dir" ]; then
    chmod -R u+w "$dir"
    rm -rf "$dir"
  fi
  mkdir -p "$(dirname "$dir")"
  mv "$stage" "$dir"
  stage=''
  touch "$dir.complete"
fi

bin="$(dirname "$dir/$exe")"
if [ "$RUNNER_OS" = Windows ]; then bin="$(cygpath -w "$bin")"; fi
echo "$bin" >> "$GITHUB_PATH"
# Runs this blood even under a manifest that pins another version, rather than one blood would download unchecked.
printf 'BLOOD_TOOLCHAIN=%s\nBLOOD_TOOLCHAIN_AUTO=0\n' "$version" >> "$GITHUB_ENV"
printf 'version=%s\npath=%s\n' "$version" "$bin" >> "$GITHUB_OUTPUT"
BLOOD_TOOLCHAIN="$version" "$dir/$exe" --version
