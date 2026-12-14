"""Verify and zip the browser extension for loading or store upload.

Usage: python -m scripts.package_extension [--out dist]
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
EXTENSION = ROOT / "extension"
PACKAGED = ("manifest.json", "background.js", "content.js", "lookup.js",
            "icons/icon-16.png", "icons/icon-32.png", "icons/icon-48.png", "icons/icon-128.png")


def referenced_files(manifest):
    files = set(manifest["icons"].values()) | set(manifest["action"]["default_icon"].values())
    files.add(manifest["background"]["service_worker"])
    files.update(manifest["background"].get("scripts", []))
    for script in manifest["content_scripts"]:
        files.update(script.get("js", []))
        files.update(script.get("css", []))
    return files


def firefox_problems(manifest):
    found = []
    if manifest["background"].get("scripts") != ["lookup.js", manifest["background"]["service_worker"]]:
        found.append("background.scripts must load lookup.js before the service worker file for Firefox")
    gecko = manifest.get("browser_specific_settings", {}).get("gecko", {})
    if not gecko.get("id"):
        found.append("browser_specific_settings.gecko.id is required for Firefox")
    if "data_collection_permissions" not in gecko:
        found.append("browser_specific_settings.gecko.data_collection_permissions is required by addons.mozilla.org")
    return found


def problems():
    found = []
    manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
    missing_from_package = referenced_files(manifest) - set(PACKAGED)
    if missing_from_package:
        found.append(f"manifest references unpackaged files: {sorted(missing_from_package)}")
    for name in PACKAGED:
        if not (EXTENSION / name).is_file():
            found.append(f"missing extension/{name}")
    found.extend(firefox_problems(manifest))
    if (EXTENSION / "lookup.js").read_bytes() != (ROOT / "site" / "lookup.js").read_bytes():
        found.append("extension/lookup.js differs from site/lookup.js; copy it again")
    return manifest, found


def package(out):
    manifest, found = problems()
    if found:
        raise SystemExit("\n".join(found))
    out.mkdir(parents=True, exist_ok=True)
    target = out / f"rentgen-ofert-extension-{manifest['version']}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in PACKAGED:
            archive.write(EXTENSION / name, name)
    return target


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=str(ROOT / "dist"))
    args = parser.parse_args(argv)
    print(package(pathlib.Path(args.out)), file=sys.stderr)


if __name__ == "__main__":
    main()
