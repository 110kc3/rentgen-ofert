"""Private reference archive: one small WebP thumbnail and a dHash fingerprint per listing.

Usage: python -m scripts.photo_archive {run,usage,get} ...
Thumbnails go to a private R2 bucket and are never published; see docs/PHOTOS.md.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import gzip
import hashlib
import io
import json
import os
import pathlib
import re
import sys
import time

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import requests
import urllib3
from PIL import Image

from scraper import photomatch, regions
from scraper.payload import shard_of, unpack_rows
from scripts import remote_storage as remote

THUMBNAIL_BOX = (200, 200)
WEBP_QUALITY = 40
MAX_DOWNLOAD_BYTES = 8_000_000
MAX_NEW_PER_RUN = 3000
WORKERS = 6
DOWNLOAD_TIMEOUT = 20
DEADLINE_MINUTES = 20
PLACEHOLDER = re.compile(r"no-photo|placeholder|brak-zdjecia", re.IGNORECASE)
OTODOM_SIZE = re.compile(r";s=\d+x\d+$")
USAGE_KEY = "_budget/photos-usage.json"
PHOTO_ERRORS = (OSError, ValueError, RuntimeError, requests.RequestException,
                urllib3.exceptions.HTTPError, Image.DecompressionBombError)
ENVIRONMENT = ("R2_ENDPOINT", "R2_PHOTOS_BUCKET", "R2_PHOTOS_ACCESS_KEY_ID", "R2_PHOTOS_SECRET_ACCESS_KEY")


def cache_path(root, region):
    return pathlib.Path(root) / "cache" / f"photos_{region}.json.gz"


def load_cache(path):
    path = pathlib.Path(path)
    if not path.exists():
        return {}
    return json.loads(gzip.decompress(path.read_bytes()))


def save_cache(path, cache):
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    body = gzip.compress(json.dumps(cache, sort_keys=True, separators=(",", ":")).encode("utf-8"), mtime=0)
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(body)
    os.replace(temporary, path)


def usable(url):
    return isinstance(url, str) and url.startswith("https://") and not PLACEHOLDER.search(url)


def smaller_source(url):
    return OTODOM_SIZE.sub(";s=400x300", url) if "olxcdn.com" in url else url


class DetailShards:
    def __init__(self, data_dir, shards):
        self.data_dir = pathlib.Path(data_dir)
        self.shards = shards
        self.loaded = {}

    def photos(self, url):
        number = shard_of(url, self.shards)
        if number not in self.loaded:
            path = self.data_dir / "d" / f"{number:02d}.json"
            self.loaded[number] = json.loads(path.read_bytes()) if path.exists() else {}
        return (self.loaded[number].get(url) or {}).get("photo_urls") or []


def candidates(data_dir):
    """Current listings with their best cover image URL, from the published payload."""
    data_dir = pathlib.Path(data_dir)
    manifest = json.loads((data_dir / "manifest.json").read_bytes())
    details = DetailShards(data_dir, manifest.get("shards", 64))
    listings = unpack_rows(json.loads((data_dir / "index.json").read_bytes()))
    chosen = {}
    for listing in listings:
        url = listing.get("url")
        if not url:
            continue
        image = listing.get("image") if usable(listing.get("image")) else None
        image = image or next((option for option in details.photos(url) if usable(option)), None)
        if image:
            chosen[url] = image
    return chosen


def thumbnail(image_bytes):
    with Image.open(io.BytesIO(image_bytes)) as image:
        image.draft("RGB", (THUMBNAIL_BOX[0] * 2, THUMBNAIL_BOX[1] * 2))
        picture = image.convert("RGB")
    picture.thumbnail(THUMBNAIL_BOX, Image.Resampling.LANCZOS)
    output = io.BytesIO()
    picture.save(output, "WEBP", quality=WEBP_QUALITY, method=6)
    return output.getvalue()


def fingerprint(image_bytes):
    return f"{photomatch.dhash(image_bytes):064x}"


def download(session, url):
    with session.get(smaller_source(url), timeout=DOWNLOAD_TIMEOUT, stream=True) as response:
        response.raise_for_status()
        body = response.raw.read(MAX_DOWNLOAD_BYTES + 1, decode_content=True)
    if len(body) > MAX_DOWNLOAD_BYTES:
        raise ValueError("image too large")
    return body


def thumbnail_key(region, digest):
    return f"{region}/{digest[:2]}/{digest}.webp"


def archive_one(bucket, session, region, image_url, today):
    original = download(session, image_url)
    small = thumbnail(original)
    digest = hashlib.sha256(small).hexdigest()
    bucket.put(thumbnail_key(region, digest), small, cache_control="private, max-age=31536000, immutable",
               content_type="image/webp")
    return {"t": digest, "h": fingerprint(original), "b": len(small), "d": today, "src": image_url}


def read_usage(bucket):
    body, _ = bucket.get(USAGE_KEY)
    return json.loads(body) if body else {}


ASSUMED_THUMBNAIL_BYTES = 8_000


def plan(chosen, cache, usage, region, ledger, *, limit=MAX_NEW_PER_RUN):
    """Pick new listings for this run within the photo share of the free tier."""
    pending = sorted(url for url in chosen if url not in cache)
    stored = sum(usage.values())
    measured = usage.get(region, 0) // len(cache) if cache else 0
    average = max(ASSUMED_THUMBNAIL_BYTES, measured)
    by_storage = max(0, (remote.PHOTO_STORAGE_CAP_BYTES - stored) // average)
    by_writes = max(0, remote.PHOTO_CLASS_A_CAP_PER_MONTH - ledger["class_a"] - 10)
    allowed = min(limit, by_storage, by_writes)
    return pending[:allowed], {"pending": len(pending), "allowed": allowed,
                               "stored_bytes": stored, "month_class_a": ledger["class_a"]}


def archive_before(deadline, bucket, session, region, image_url, today):
    if time.monotonic() > deadline:
        return None
    return archive_one(bucket, session, region, image_url, today)


def run(bucket, data_dir, cache_file, region, *, session=None, now=None, limit=MAX_NEW_PER_RUN,
        deadline_minutes=DEADLINE_MINUTES, log=print):
    regions.get_region(region)
    now = now or dt.datetime.now(dt.timezone.utc)
    session = session or requests.Session()
    session.headers.update(photomatch.HEADERS)
    cache = load_cache(cache_file)
    chosen = candidates(data_dir)
    ledger = remote.read_ledger(bucket, now)
    usage = read_usage(bucket)
    selected, report = plan(chosen, cache, usage, region, ledger, limit=limit)
    today = now.date().isoformat()
    deadline = time.monotonic() + deadline_minutes * 60
    failures = skipped = 0
    try:
        with concurrent.futures.ThreadPoolExecutor(WORKERS) as pool:
            futures = {pool.submit(archive_before, deadline, bucket, session, region, chosen[url], today): url
                       for url in selected}
            for future in concurrent.futures.as_completed(futures):
                try:
                    entry = future.result()
                except PHOTO_ERRORS:
                    failures += 1
                    continue
                if entry is None:
                    skipped += 1
                else:
                    cache[futures[future]] = entry
    finally:
        save_cache(cache_file, cache)
        usage[region] = sum({entry["t"]: entry["b"] for entry in cache.values()}.values())
        bucket.put(USAGE_KEY, json.dumps(usage, sort_keys=True).encode("utf-8"), cache_control="no-store")
        spent = remote.record_ledger(bucket, now, ledger)
    report.update({"archived": len(selected) - failures - skipped, "failed": failures,
                   "skipped_at_deadline": skipped, "listings": len(cache),
                   "region_bytes": usage[region], "month_class_a_after": spent["class_a"]})
    log(json.dumps(report))
    return report


def from_environment(environ=os.environ):
    missing = [name for name in ENVIRONMENT if not environ.get(name)]
    if missing:
        raise ValueError(f"missing environment: {', '.join(missing)}")
    return remote.Bucket(environ["R2_ENDPOINT"], environ["R2_PHOTOS_BUCKET"],
                         environ["R2_PHOTOS_ACCESS_KEY_ID"], environ["R2_PHOTOS_SECRET_ACCESS_KEY"])


def fetch(bucket, region, cache_file, listing_url, output):
    entry = load_cache(cache_file).get(listing_url)
    if not entry:
        raise ValueError("no archived photo for this listing")
    body, _ = bucket.get(thumbnail_key(region, entry["t"]))
    if body is None or hashlib.sha256(body).hexdigest() != entry["t"]:
        raise ValueError("archived thumbnail is missing or damaged")
    pathlib.Path(output).write_bytes(body)
    return {**entry, "output": str(output)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    archive = sub.add_parser("run")
    archive.add_argument("region")
    archive.add_argument("--data-dir", type=pathlib.Path)
    archive.add_argument("--root", type=pathlib.Path, default=ROOT_DIR)
    archive.add_argument("--limit", type=int, default=MAX_NEW_PER_RUN)
    archive.add_argument("--deadline-minutes", type=float, default=DEADLINE_MINUTES)
    sub.add_parser("usage")
    get = sub.add_parser("get")
    get.add_argument("region")
    get.add_argument("cache", type=pathlib.Path)
    get.add_argument("listing_url")
    get.add_argument("output", type=pathlib.Path)
    args = parser.parse_args(argv)
    try:
        bucket = from_environment()
        if args.command == "run":
            data_dir = args.data_dir or args.root / "site" / "data" / args.region
            result = run(bucket, data_dir, cache_path(args.root, args.region), args.region, limit=args.limit,
                         deadline_minutes=args.deadline_minutes, log=lambda line: None)
        elif args.command == "usage":
            now = dt.datetime.now(dt.timezone.utc)
            result = {"regions": read_usage(bucket), "storage_cap": remote.PHOTO_STORAGE_CAP_BYTES,
                      "month": remote.read_ledger(bucket, now), "class_a_cap": remote.PHOTO_CLASS_A_CAP_PER_MONTH}
        else:
            result = fetch(bucket, args.region, args.cache, args.listing_url, args.output)
    except (OSError, ValueError, RuntimeError, regions.RegionCatalogError) as exc:
        parser.exit(1, f"photo archive: {exc}\n")
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
