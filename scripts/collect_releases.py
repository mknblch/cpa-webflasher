#!/usr/bin/env python3
"""Collect published firmware release assets into a same-origin directory for GitHub Pages."""

import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request

SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")
DEFAULT_MAX_RELEASES = 5
DEFAULT_BOARD_META = {
    "schemaVersion": 1,
    "board": "M5Stack Cardputer ADV",
    "chip": "ESP32-S3FN8",
    "flashSize": "8MB",
}


def safe_asset_name(raw_path: str) -> str:
    """Validate and return a single-segment filename from a manifest part path."""
    if not isinstance(raw_path, str):
        raise ValueError(f"Invalid asset path type: {type(raw_path).__name__}")
    candidate = raw_path[2:] if raw_path.startswith("./") else raw_path
    if not candidate or candidate in (".", "..") or "/" in candidate or "\\" in candidate:
        raise ValueError(f"Unsafe asset path: {raw_path!r}")
    if ".." in candidate or not SAFE_NAME_RE.match(candidate):
        raise ValueError(f"Unsafe asset filename: {raw_path!r}")
    return candidate


def verify_sha256(data: bytes, expected_hex: str | None) -> bool:
    """Return True if expected_hex is empty/None or matches SHA-256 of data."""
    if not expected_hex:
        return True
    actual = hashlib.sha256(data).hexdigest().lower()
    return actual == expected_hex.lower()


def select_release_assets(releases: list[dict], max_releases: int = DEFAULT_MAX_RELEASES) -> list[tuple[dict, dict, dict[str, dict]]]:
    """Filter non-draft releases that contain a manifest.json asset, up to max_releases."""
    selected = []
    for release in releases:
        if release.get("draft"):
            continue
        assets_by_name = {
            asset["name"]: asset
            for asset in release.get("assets", [])
            if isinstance(asset, dict) and asset.get("name")
        }
        manifest_asset = assets_by_name.get("manifest.json")
        if not manifest_asset:
            continue
        selected.append((release, manifest_asset, assets_by_name))
        if len(selected) >= max_releases:
            break
    return selected


def merge_builds(manifests: list[dict]) -> list[dict]:
    """Merge builds newest-first, deduplicating by build id."""
    merged = []
    seen_ids = set()
    for manifest in manifests:
        for build in manifest.get("builds", []):
            build_id = build.get("id")
            if not build_id or build_id in seen_ids:
                continue
            seen_ids.add(build_id)
            merged.append(build)
    return merged


def _http_get_bytes(url: str, token: str | None = None, accept: str = "application/octet-stream") -> bytes:
    headers = {
        "Accept": accept,
        "User-Agent": "cpa-webflasher-collect-releases",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def _download_asset(asset: dict, token: str | None = None) -> bytes:
    browser_url = asset.get("browser_download_url")
    if browser_url:
        return _http_get_bytes(browser_url, token=None, accept="application/octet-stream")
    api_url = asset.get("url")
    if api_url:
        return _http_get_bytes(api_url, token=token, accept="application/octet-stream")
    raise ValueError(f"Asset {asset.get('name')!r} has no download URL")


def collect_releases(
    repo: str,
    out_dir: str,
    token: str | None = None,
    max_releases: int = DEFAULT_MAX_RELEASES,
) -> int:
    """Fetch release manifests and firmware binaries into out_dir. Returns build count written."""
    api_url = f"https://api.github.com/repos/{repo}/releases?per_page=20"
    try:
        raw_releases = _http_get_bytes(api_url, token=token, accept="application/vnd.github+json")
    except urllib.error.HTTPError as exc:
        print(f"Warning: failed to query releases for {repo} (HTTP {exc.code}). Keeping existing manifest.", file=sys.stderr)
        return 0
    except urllib.error.URLError as exc:
        print(f"Warning: network error querying releases for {repo}: {exc}. Keeping existing manifest.", file=sys.stderr)
        return 0

    releases = json.loads(raw_releases.decode("utf-8"))
    if not isinstance(releases, list):
        print("Warning: unexpected releases API response. Keeping existing manifest.", file=sys.stderr)
        return 0

    selected = select_release_assets(releases, max_releases=max_releases)
    if not selected:
        print(f"No published releases with manifest.json found in {repo}.")
        return 0

    os.makedirs(out_dir, exist_ok=True)
    valid_manifests = []
    board_meta = dict(DEFAULT_BOARD_META)

    for release, manifest_asset, assets_by_name in selected:
        tag = release.get("tag_name") or release.get("name") or "unknown"
        try:
            manifest_bytes = _download_asset(manifest_asset, token=token)
            manifest = json.loads(manifest_bytes.decode("utf-8"))
        except Exception as exc:
            print(f"Warning: skipping release {tag}: could not load manifest.json ({exc}).", file=sys.stderr)
            continue

        valid_builds = []
        for build in manifest.get("builds", []):
            build_ok = True
            staged_files: list[tuple[str, bytes]] = []
            presets = build.get("presets", {})
            if not isinstance(presets, dict) or not presets:
                continue

            for preset in presets.values():
                for part in preset.get("parts", []):
                    try:
                        filename = safe_asset_name(part.get("path", ""))
                    except ValueError as exc:
                        print(f"Warning: skipping build {build.get('id')} in {tag}: {exc}", file=sys.stderr)
                        build_ok = False
                        break

                    asset = assets_by_name.get(filename)
                    if not asset:
                        print(f"Warning: skipping build {build.get('id')} in {tag}: missing asset {filename}", file=sys.stderr)
                        build_ok = False
                        break

                    try:
                        data = _download_asset(asset, token=token)
                    except Exception as exc:
                        print(f"Warning: skipping build {build.get('id')} in {tag}: download failed for {filename} ({exc})", file=sys.stderr)
                        build_ok = False
                        break

                    expected_sha = part.get("sha256")
                    if not verify_sha256(data, expected_sha):
                        print(f"Warning: skipping build {build.get('id')} in {tag}: SHA-256 mismatch for {filename}", file=sys.stderr)
                        build_ok = False
                        break

                    part["path"] = f"./{filename}"
                    staged_files.append((filename, data))

                if not build_ok:
                    break

            if build_ok and staged_files:
                for filename, data in staged_files:
                    target_path = os.path.join(out_dir, filename)
                    with open(target_path, "wb") as f:
                        f.write(data)
                valid_builds.append(build)

        if valid_builds:
            for key in ("schemaVersion", "board", "chip", "flashSize"):
                if key in manifest:
                    board_meta[key] = manifest[key]
            valid_manifests.append({"builds": valid_builds})
            print(f"Collected {len(valid_builds)} build(s) from release {tag}.")

    merged_builds = merge_builds(valid_manifests)
    if not merged_builds:
        print("No valid builds collected from releases; keeping existing manifest.")
        return 0

    output_manifest = {
        **board_meta,
        "builds": merged_builds,
    }
    manifest_out_path = os.path.join(out_dir, "manifest.json")
    with open(manifest_out_path, "w", encoding="utf-8") as f:
        json.dump(output_manifest, f, indent=2)
        f.write("\n")

    print(f"Wrote {manifest_out_path} with {len(merged_builds)} build(s).")
    return len(merged_builds)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(f"Usage: {argv[0]} <out_dir>", file=sys.stderr)
        return 1

    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    if not repo:
        print("Error: GITHUB_REPOSITORY environment variable is required.", file=sys.stderr)
        return 1

    token = os.environ.get("GITHUB_TOKEN", "").strip() or None
    max_releases_raw = os.environ.get("MAX_RELEASES", str(DEFAULT_MAX_RELEASES)).strip()
    try:
        max_releases = max(1, int(max_releases_raw))
    except ValueError:
        max_releases = DEFAULT_MAX_RELEASES

    collect_releases(repo=repo, out_dir=argv[1], token=token, max_releases=max_releases)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
