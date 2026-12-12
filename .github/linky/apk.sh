#!/usr/bin/env bash
set -euo pipefail

build="$RUNNER_TEMP/android.json"
url=$(jq -er '.[0].artifacts.buildArtifactsUrl | select(startswith("https://"))' "$build")
archive="$RUNNER_TEMP/artifacts"
curl -fsSL --proto '=https' "$url" -o "$archive"
mkdir -p dist
python3 - "$archive" > dist/linky.apk <<'PY'
import shutil, sys, tarfile, zipfile
from pathlib import PurePosixPath

def is_apk(name):
    return name.endswith(".apk") and not PurePosixPath(name).name.startswith("._")

# EAS can return a single file or an archive. Never unpack arbitrary paths.
source = sys.argv[1]
if tarfile.is_tarfile(source):
    with tarfile.open(source) as files:
        apk, = [f for f in files if f.isfile() and is_apk(f.name)]
        shutil.copyfileobj(files.extractfile(apk), sys.stdout.buffer)
else:
    with zipfile.ZipFile(source) as files:
        if "AndroidManifest.xml" in files.namelist():
            with open(source, "rb") as apk:
                shutil.copyfileobj(apk, sys.stdout.buffer)
        else:
            apk, = [f for f in files.namelist() if is_apk(f)]
            with files.open(apk) as stream:
                shutil.copyfileobj(stream, sys.stdout.buffer)
PY
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
cert=b25bff918aff29a75134c00fdd2583704456dd0cf70998d62551477b73f00793
"$tools/apksigner" verify --print-certs dist/linky.apk > "$RUNNER_TEMP/cert"
grep -Eq "certificate SHA-256 digest: $cert$" "$RUNNER_TEMP/cert"
"$tools/aapt" dump badging dist/linky.apk > "$RUNNER_TEMP/badging"
number=$(jq -r '.[0].appBuildVersion' "$build")
grep -Fq "package: name='fit.linky.app' versionCode='$number' versionName='${RELEASE_TAG#linky-v}'" "$RUNNER_TEMP/badging"
