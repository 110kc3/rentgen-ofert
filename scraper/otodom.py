"""Otodom scraper — region-wide sale listings (RENTGEN_REGION).

Otodom is a Next.js app that ships the full search result set inside a
`<script id="__NEXT_DATA__">` JSON blob in the initial HTML, so no headless
browser is needed - a plain GET + JSON parse is enough.
"""
from __future__ import annotations

import json
import os
import re
import time

import requests

from . import bands, coverage
from .normalize import otodom_rooms, region_slug, take_unseen, to_int
from .regions import portal_slug
from .identity import known_floor

BASE = "https://www.otodom.pl"
REGION = os.environ.get("RENTGEN_REGION", "slaskie")
PORTAL_REGION = portal_slug(REGION, "otodom")
SEARCH = {
    "house": f"/pl/wyniki/sprzedaz/dom/{PORTAL_REGION}",
    "flat": f"/pl/wyniki/sprzedaz/mieszkanie/{PORTAL_REGION}",
}
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
}
PAGE_SIZE = 72

_NEXT = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
_REFUSAL_STATUSES = (403, 405, 429)
_ESTATE_FOR_TYPE = {"house": "HOUSE", "flat": "FLAT"}

def _new_request_stats():
    return {"started": time.monotonic(), "attempted": 0, "successful": 0,
            "first_refusal": None}

def _note_refusal(stats, typ, tag, page, status):
    if stats is None or status not in _REFUSAL_STATUSES \
            or stats["first_refusal"] is not None:
        return
    stats["first_refusal"] = {
        "http_status": status,
        "type": typ,
        "tag": tag,
        "page": page,
        "successful_before": stats["successful"],
        "elapsed_s": round(time.monotonic() - stats["started"], 1),
    }

def _note_townless_ad(stats, items):
    if stats is None or "townless_location" in stats:
        return
    townless = next((it["location"] for it in items if it.get("location")
                     and not _place_name(it["location"], "city")), None)
    if townless is not None:
        stats["townless_location"] = location_shape(townless)

def _log_towns(stats, ads, log):
    named = sum(1 for ad in ads if ad.get("locality"))
    log(f"  otodom towns: {named}/{len(ads)} ads name a town")
    if "townless_location" in stats:
        log("  otodom location fields of an ad without a town: "
            + json.dumps(stats["townless_location"], ensure_ascii=False))

def _finish_request_stats(stats, log):
    elapsed = round(time.monotonic() - stats["started"], 1)
    public = {"attempted": stats["attempted"],
              "successful": stats["successful"],
              "elapsed_s": elapsed,
              "first_refusal": stats["first_refusal"]}
    first = public["first_refusal"]
    if first:
        refusal = (f"first refusal: HTTP {first['http_status']} at "
                   f"{first['type']}/{first['tag']} page {first['page']} after "
                   f"{first['successful_before']} successful request(s), "
                   f"{first['elapsed_s']:.1f}s")
    else:
        refusal = "first refusal: none"
    log(f"  otodom requests: {public['successful']}/{public['attempted']} "
        f"successful in {elapsed:.1f}s; {refusal}")
    return public

def extract_search_ads(html: str) -> dict:
    """Pull the searchAds object out of a result page's __NEXT_DATA__."""
    m = _NEXT.search(html)
    if not m:
        raise ValueError("Otodom: __NEXT_DATA__ not found (layout changed?)")
    data = json.loads(m.group(1))
    return data["props"]["pageProps"]["data"]["searchAds"]

_GEOCODED_LEVEL = {"city": "city_or_village", "district": "district",
                   "province": "voivodeship"}

def _place_name(location, field):
    """The address field, or the same level of the ad's reverse geocoding."""
    named = ((location.get("address") or {}).get(field) or {}).get("name")
    if named:
        return named
    places = (location.get("reverseGeocoding") or {}).get("locations") or []
    return next((place.get("name") for place in places
                 if place.get("locationLevel") == _GEOCODED_LEVEL[field]), None)

def location_shape(value):
    """Field names and location levels only, never the values of an ad."""
    if isinstance(value, dict):
        return {key: (inner if key == "locationLevel" else location_shape(inner))
                for key, inner in value.items() if key != "__typename"}
    if isinstance(value, list):
        return [location_shape(inner) for inner in value]
    return None if value is None else type(value).__name__

def parse_items(items, typ: str, region: str = REGION):
    """Turn raw Otodom ad dicts into normalized listing dicts."""
    expected_estate = _ESTATE_FOR_TYPE.get(typ)
    if expected_estate is None:
        raise ValueError(f"unsupported Otodom listing type: {typ}")
    out = []
    for it in items:
        estate = it.get("estate")
        if estate != expected_estate:
            continue
        location = it.get("location") or {}
        loc = location.get("address") or {}
        province = _place_name(location, "province") or ""
        if province and region_slug(province) != region:
            continue
        price = it.get("totalPrice") or {}
        ppm = it.get("pricePerSquareMeter") or {}
        images = it.get("images") or []
        slug = it.get("slug")
        floor = known_floor(it.get("floorNumber"))
        out.append({
            "source": "otodom",
            "source_id": str(it["id"]) if it.get("id") is not None else None,
            "url": f"{BASE}/pl/oferta/{slug}" if slug else None,
            "title": it.get("title"),
            "type": typ,
            "price": price.get("value"),
            "area": it.get("areaInSquareMeters"),
            "price_per_m2": ppm.get("value"),
            "rooms": otodom_rooms(it.get("roomsNumber")),
            "plot_area": it.get("terrainAreaInSquareMeters"),
            "floor": floor if floor is not None else it.get("floorNumber"),
            "locality": _place_name(location, "city"),
            "district": _place_name(location, "district"),
            "street": (loc.get("street") or {}).get("name") if loc.get("street") else None,
            "is_private": it.get("isPrivateOwner"),
            "market": (it.get("market") or "").lower() or None,
            "agency": (it.get("agency") or {}).get("name") if it.get("agency") else None,
            "image": images[0].get("medium") or images[0].get("large") if images else None,
            "created": it.get("dateCreated"),
            "also_on": [],
        })
    return out

def _walk(path, typ, tag, max_pages, delay, session, log, seen, out, extra="",
          request_stats=None):
    """Page through one search (optionally price-banded). Returns its cov row."""
    page = 1
    got = 0
    served = 0
    served_keys = set()
    kept_keys = set()
    total_pages = None
    total_ads = None
    stopped = coverage.OK
    error = None
    http_status = None
    while page <= max_pages:
        url = f"{BASE}{path}?page={page}&limit={PAGE_SIZE}" + (f"&{extra}" if extra else "")
        if request_stats is not None:
            request_stats["attempted"] += 1
        try:
            r = session.get(url, headers=HEADERS, timeout=30)
            r.raise_for_status()
            sa = extract_search_ads(r.text)
        except Exception as exc:
            stopped = coverage.ERROR
            error, http_status = coverage.error_details(exc)
            _note_refusal(request_stats, typ, tag, page, http_status)
            log(f"  otodom {typ}/{tag} page {page} error: {exc}")
            break
        if request_stats is not None:
            request_stats["successful"] += 1
        items = sa.get("items") or []
        served += len(items)
        served_keys.update(coverage.listing_key(
            typ, it.get("slug") or it.get("id")) for it in items)
        parsed = parse_items(items, typ)
        _note_townless_ad(request_stats, items)
        kept_keys.update(coverage.listing_key(
            typ, a.get("url") or a.get("source_id")) for a in parsed)
        batch = take_unseen(parsed, seen)
        out.extend(batch)
        got += len(batch)
        pg = sa.get("pagination") or {}
        total_pages = pg.get("totalPages", 1) or 1
        total_ads = pg.get("totalItems") or total_ads
        log(f"  otodom {typ}/{tag} page {page}/{min(total_pages, max_pages)}: +{len(batch)}")
        if not items:
            break
        if page >= min(total_pages, max_pages):
            stopped = (coverage.OUR_CAP if total_pages > max_pages
                       else coverage.OK)
            break
        page += 1
        time.sleep(delay)
    return coverage.row("otodom", typ, tag, page, got, stopped,
                        portal_pages=total_pages, portal_total=total_ads,
                        served=served,
                        served_keys=served_keys, kept_keys=kept_keys,
                        error=error, http_status=http_status)

def scrape(max_pages: int = 50, delay: float = 0.7, session=None, log=print,
           types=("house", "flat"), banded=False):
    session = session or requests.Session()
    out = []
    cov = []
    request_stats = _new_request_stats()
    pacer = bands.Pacer("otodom", delay=delay, log=log)
    try:
        for typ, path in SEARCH.items():
            if typ not in types:
                continue
            seen = set()
            pacer.pause()
            row = pacer.attempt(
                typ,
                lambda: _walk(path, typ, REGION, max_pages, delay, session,
                              log, seen, out, request_stats=request_stats),
                retry_if=lambda r: coverage.unique_seen_by(r) == 0)
            row["role"] = coverage.PARENT
            cov.append(row)
            if not banded or not bands.overflows(row, "otodom"):
                continue
            log(f"  otodom {typ}: {row.get('portal_total')} ads stated after "
                f"the full baseline — experimentally subdividing by price")
            rows, seeds = bands.subdivide(
                "otodom",
                lambda lo, hi, tag: _walk(
                    path, typ, tag, max_pages, delay, session, log, seen, out,
                    bands.qs("otodom", lo, hi), request_stats=request_stats),
                log=log, pacer=pacer)
            cov.extend(rows)
            totals_ok = bands.check_totals(
                "otodom", typ, row.get("portal_total"), seeds, log=log)
            bands.record_partition(row, seeds, totals_ok)
    finally:
        _log_towns(request_stats, out, log)
        scrape.last_request_stats = _finish_request_stats(request_stats, log)
    scrape.last_coverage = cov
    return out
