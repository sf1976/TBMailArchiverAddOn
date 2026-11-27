#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DIST_DIR="${ROOT_DIR}/dist"
OUT_FILE="${DIST_DIR}/mail-archiver-thunderbird.xpi"
UPDATES_JSON="${DIST_DIR}/updates.json"
POLICIES_JSON="${DIST_DIR}/policies.example.json"

UPDATE_BASE_URL="${UPDATE_BASE_URL-https://raw.githubusercontent.com/sf1976/TBMailArchiverAddOn/main/dist}"
UPDATE_BASE_URL="${UPDATE_BASE_URL%/}"

mkdir -p "${DIST_DIR}"
rm -f "${OUT_FILE}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

node - "${ROOT_DIR}/manifest.json" "${TMP_DIR}/manifest.json" "${UPDATE_BASE_URL}" <<'JS'
const fs = require('fs');
const [src, dst, updateBase] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(src, 'utf8'));
if (updateBase) {
    manifest.browser_specific_settings = manifest.browser_specific_settings || {};
    manifest.browser_specific_settings.gecko = manifest.browser_specific_settings.gecko || {};
    manifest.browser_specific_settings.gecko.update_url = `${updateBase}/updates.json`;
}
fs.writeFileSync(dst, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
JS

python3 - "${ROOT_DIR}" "${TMP_DIR}/manifest.json" "${OUT_FILE}" <<'PY'
import os, sys, zipfile
root, manifest_path, out_file = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(manifest_path, "manifest.json")
    for folder in ("icons", "src"):
        for dirpath, _, filenames in os.walk(os.path.join(root, folder)):
            for fname in sorted(filenames):
                full = os.path.join(dirpath, fname)
                zf.write(full, os.path.relpath(full, root))
PY

if [[ -n "${UPDATE_BASE_URL}" ]]; then
    SHA256_HASH="$(sha256sum "${OUT_FILE}" | awk '{print $1}')"
    node - "${ROOT_DIR}/manifest.json" "${UPDATES_JSON}" "${POLICIES_JSON}" "${UPDATE_BASE_URL}" "${SHA256_HASH}" <<'JS'
const fs = require('fs');
const [manifestPath, updatesPath, policiesPath, updateBase, sha256] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const addonId = manifest.browser_specific_settings.gecko.id;
const version = manifest.version;
const minVer = manifest.browser_specific_settings.gecko.strict_min_version || '128.0';
const xpiUrl = `${updateBase}/mail-archiver-thunderbird.xpi`;

fs.writeFileSync(updatesPath, JSON.stringify({
    addons: {
        [addonId]: {
            updates: [{
                version,
                update_link: xpiUrl,
                update_hash: `sha256:${sha256}`,
                applications: { gecko: { strict_min_version: minVer } },
            }],
        },
    },
}, null, 2) + '\n', 'utf8');

fs.writeFileSync(policiesPath, JSON.stringify({
    policies: {
        ExtensionSettings: {
            [addonId]: {
                installation_mode: 'force_installed',
                install_url: xpiUrl,
            },
        },
    },
}, null, 2) + '\n', 'utf8');
JS
fi

echo "Built ${OUT_FILE} ($(du -h "${OUT_FILE}" | cut -f1))"
