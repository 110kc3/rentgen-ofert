"""Build the national portal-link lookup from the overlaid regional payloads.

Usage: python -m scripts.build_lookup [--site site]

Reads every catalog region that has site/data/<slug>/manifest.json, maps each
portal ad identity seen on a current or archived card to that card, and writes
site/lookup/manifest.json plus NN.json shards. See docs/LOOKUP.md.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import sys
from urllib.parse import urlsplit

from scraper.payload import shard_of, unpack_rows

LOOKUP_SCHEMA = 1
TARGET_SHARD_BYTES = 120_000
MIN_SHARDS = 16
MAX_SHARDS = 1024
TITLE_LIMIT = 90

PORTAL_PATTERNS = (
    ("otodom", ("otodom.pl",), re.compile(r"-ID([0-9A-Za-z]{3,})(?:[/.]|$)")),
    ("olx", ("olx.pl",), re.compile(r"-ID([0-9A-Za-z]{3,})\.html$")),
    ("gratka", ("gratka.pl",), re.compile(r"/ob/(\d{4,})(?:/|$)")),
    ("morizon", ("morizon.pl",), re.compile(r"mzn(\d{4,})(?:[/.]|$)")),
    ("nol", ("nieruchomosci-online.pl",), re.compile(r"/(\d{4,})\.html$")),
)


def portal_key(url):
    if not isinstance(url, str):
        return None
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    host = parts.hostname.lower()
    for portal, domains, pattern in PORTAL_PATTERNS:
        if any(host == domain or host.endswith("." + domain) for domain in domains):
            match = pattern.search(parts.path)
            return f"{portal}:{match[1]}" if match else None
    return None


def card_urls(face, detail):
    urls = [face.get("url")]
    for field in ("offers", "timeline"):
        urls.extend(entry.get("url") for entry in detail.get(field) or [] if isinstance(entry, dict))
    cheapest = detail.get("cheapest")
    if isinstance(cheapest, dict):
        urls.append(cheapest.get("url"))
    return [url for url in urls if isinstance(url, str) and url]


def offer_events(detail):
    events = [e for e in detail.get("timeline") or []
              if isinstance(e, dict) and e.get("kind") in ("listed", "relist", "price")]
    return sorted(events, key=lambda e: e.get("date") or "")


def has_price(event):
    return isinstance(event.get("price"), (int, float))


def displayed_offer_url(face, detail, events):
    priced_urls = [e.get("url") for e in events if has_price(e)]
    cheapest = detail.get("cheapest") if isinstance(detail.get("cheapest"), dict) else {}
    preferred = [url for url in (cheapest.get("url"), face.get("url")) if url in priced_urls]
    if preferred:
        return preferred[0]
    return priced_urls[-1] if priced_urls and face.get("price") is None else None


def replaced_offer_url(events, relist):
    last_prices = {}
    for event in events[:events.index(relist)]:
        if has_price(event):
            last_prices[event.get("url")] = event["price"]
    return min(last_prices, key=last_prices.get, default=None)


def same_offer_events(face, detail):
    events = offer_events(detail)
    url = displayed_offer_url(face, detail, events)
    chain = []
    while events:
        own = [e for e in events if e.get("url") == url]
        chain = own + chain
        relist = next((e for e in own if e.get("kind") == "relist"), None)
        if relist is None:
            break
        url = replaced_offer_url(events, relist)
        events = events[:events.index(relist)]
    return chain


def observed_prices(face, detail, events):
    if any(map(has_price, offer_events(detail))):
        return [(e.get("date"), e["price"]) for e in events if has_price(e)]
    return [(p.get("date"), p["price"]) for p in face.get("price_history") or []
            if isinstance(p, dict) and isinstance(p.get("price"), (int, float))]


def summarize(face, detail):
    offer_history = same_offer_events(face, detail)
    observed = observed_prices(face, detail, offer_history)
    prices = [price for _, price in observed]
    timeline = [e for e in detail.get("timeline") or [] if isinstance(e, dict)]
    relists = sum(1 for e in timeline if e.get("kind") == "relist")
    summary = {
        "ti": (face.get("title") or "")[:TITLE_LIMIT] or None,
        "ty": face.get("type"),
        "lc": face.get("locality"),
        "ar": face.get("area"),
        "rm": face.get("rooms"),
        "fs": face.get("first_seen"),
        "p": face.get("price") if face.get("price") is not None else (prices[-1] if prices else None),
        "p0": prices[0] if prices else None,
        "p0d": observed[0][0] if observed else None,
        "pmax": max(prices) if prices else None,
        "pc": sum(1 for e in offer_history if e.get("kind") == "price") or None,
        "rl": relists or (1 if face.get("relisted") else None),
        "dl": face.get("delisted"),
        "sd": True if face.get("sold") else None,
        "src": face.get("sources") or ([face["source"]] if face.get("source") else None),
    }
    return {key: value for key, value in summary.items() if value not in (None, "", [])}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def detail_shards(directory, namespace, count):
    shards = {}
    for index in range(count):
        path = directory / namespace / f"{index:02d}.json"
        if path.exists():
            shards.update(read_json(path))
    return shards


def region_cards(directory):
    manifest = read_json(directory / "manifest.json")
    shards = int(manifest.get("shards") or 64)
    faces = unpack_rows(read_json(directory / "index.json"))
    details = detail_shards(directory, "d", shards)
    for face in faces:
        if face.get("url"):
            yield {"c": face["url"]}, face, details.get(face["url"]) or {}
    archive_path = directory / "archive.json"
    if not archive_path.exists():
        return
    archive_info = manifest.get("archive") or {}
    raw_archive = read_json(archive_path)
    archive_details = (detail_shards(directory, "a", int(archive_info.get("shards") or shards))
                       if isinstance(raw_archive, dict) else {})
    for face in unpack_rows(raw_archive):
        key = face.get("detail_key")
        if key:
            yield {"a": key}, face, archive_details.get(key) or {}
        elif face.get("url"):
            yield {"c": face["url"], "x": True}, face, face


def collect(site, catalog):
    entries = {}
    regions = []
    for region in catalog["regions"]:
        directory = site / "data" / region["slug"]
        if region.get("enabled") is False or not (directory / "manifest.json").exists():
            continue
        meta_path = directory / "meta.json"
        meta = read_json(meta_path) if meta_path.exists() else {}
        cards = 0
        for reference, face, detail in region_cards(directory):
            cards += 1
            entry = {"r": region["slug"], **reference, "s": summarize(face, detail)}
            for key in dict.fromkeys(filter(None, map(portal_key, card_urls(face, detail)))):
                entries.setdefault(key, []).append(entry)
        regions.append({"slug": region["slug"], "label": region["label"],
                        "updated": meta.get("updated"), "cards": cards})
    for matches in entries.values():
        matches.sort(key=lambda entry: ("a" in entry, bool(entry.get("x"))))
    return entries, regions


def shard_count(entries):
    approximate = sum(len(json.dumps(v, ensure_ascii=False)) + 24 for v in entries.values())
    count = MIN_SHARDS
    while count < MAX_SHARDS and approximate / count > TARGET_SHARD_BYTES:
        count *= 2
    return count


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def write(site, entries, regions):
    shards = shard_count(entries)
    buckets = [dict() for _ in range(shards)]
    for key in sorted(entries):
        buckets[shard_of(key, shards)][key] = entries[key]
    texts = [encode(bucket) for bucket in buckets]
    digest = hashlib.sha256(f"rentgen-lookup-v{LOOKUP_SCHEMA}\0".encode())
    for text in texts:
        data = text.encode("utf-8")
        digest.update(len(data).to_bytes(8, "big"))
        digest.update(data)
    manifest = {"schema": LOOKUP_SCHEMA, "v": digest.hexdigest()[:20], "shards": shards,
                "keys": len(entries), "regions": regions}
    target = site / "lookup"
    staging = site / ".lookup.tmp"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    for index, text in enumerate(texts):
        (staging / f"{index:03d}.json").write_text(text, encoding="utf-8")
    (staging / "manifest.json").write_text(encode(manifest), encoding="utf-8")
    previous = site / ".lookup.old"
    shutil.rmtree(previous, ignore_errors=True)
    if target.exists():
        os.replace(target, previous)
    os.replace(staging, target)
    shutil.rmtree(previous, ignore_errors=True)
    return manifest


def build(site):
    site = pathlib.Path(site)
    catalog = read_json(site / "regions.json")
    entries, regions = collect(site, catalog)
    return write(site, entries, regions)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--site", default="site")
    args = parser.parse_args(argv)
    manifest = build(args.site)
    print(f"lookup: {manifest['keys']} portal ads in {manifest['shards']} shards from "
          f"{len(manifest['regions'])} region(s) (v={manifest['v']})", file=sys.stderr)


if __name__ == "__main__":
    main()
