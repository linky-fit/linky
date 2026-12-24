#!/bin/bash
set -euo pipefail

# SDWebImage 5.21.6's WebImage/PrivacyInfo.xcprivacy also describes Hermes
# and QuickCrypto's OpenSSL here: file metadata inside the app container.
manifest="$PROJECT_DIR/../privacy/PrivacyInfo.xcprivacy"

# CocoaPods signs these copies when embedding them. Keep any upstream manifest.
for framework in hermes-engine/Pre-built/hermesvm ExpoImageManipulator/SDWebImage; do
  target="$PODS_XCFRAMEWORKS_BUILD_DIR/$framework.framework/PrivacyInfo.xcprivacy"
  if [[ ! -e "$target" ]]; then
    cp "$manifest" "$target"
  fi
done

# QuickCrypto links OpenSSL statically, so its resources travel separately.
bundle="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/QuickCryptoOpenSSL.bundle"
mkdir -p "$bundle"
cp "$manifest" "$bundle/"
info="$bundle/Info.plist"
plutil -create xml1 "$info"
plutil -insert CFBundlePackageType -string BNDL "$info"
plutil -insert CFBundleIdentifier -string "$PRODUCT_BUNDLE_IDENTIFIER.QuickCryptoOpenSSL" "$info"
plutil -insert CFBundleName -string QuickCryptoOpenSSL "$info"
plutil -insert CFBundleInfoDictionaryVersion -string 6.0 "$info"
plutil -insert CFBundleShortVersionString -string 1.0 "$info"
plutil -insert CFBundleVersion -string 1 "$info"
