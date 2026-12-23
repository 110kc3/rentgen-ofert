"""Listing coordinates for the map view (GUGiK UUG geocoder + local cache).

Portals give a locality and sometimes a street — no coordinates. We geocode
the *unique* locality / locality+street strings through the free UUG service
(the same one rcncheck/uldk use), convert EPSG:2180 -> WGS84 in pure Python,
and keep a committed cache (``cache/geo_cache.json``) so CI never re-asks.
UUG can return several identically named places across Poland.  Results are
therefore selected by the region's two-digit TERYT prefix and cache keys carry
that prefix too; a cached Sosnowiec from Lubelskie can never leak into Śląskie.
Each run does at most ``max_new`` fresh lookups: town names first (one lookup
covers hundreds of listings), then streets by how many listings need them —
so the map is town-accurate immediately and street-accurate over time.

Listings gain ``ll: [lat, lon]`` and ``llp: "s"|"t"`` (street/town precision).
Addresses UUG cannot match are cached as misses and retried after RETRY_DAYS;
failed requests are never cached. See README.md for the outage limits.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import pathlib
import re
import time
from collections import Counter

from .rcn import _fold
from .uldk import UUG, HEADERS

RETRY_DAYS = 60
DELAY = 0.15
MAX_CONSECUTIVE_FAILURES = 5
CONTROL_TOWN = "Warszawa"
BUDGET_S = 600
STREET_WORD = re.compile(r"^\s*(?:ul\.\s*|ul\s+|ulica\s+)", re.IGNORECASE)

_A = 6378137.0
_F = 1 / 298.257222101
_E2 = _F * (2 - _F)
_EP2 = _E2 / (1 - _E2)
_K0 = 0.9993
_LON0 = math.radians(19.0)
_FE, _FN = 500000.0, -5300000.0
_E1 = (1 - math.sqrt(1 - _E2)) / (1 + math.sqrt(1 - _E2))
_MU_D = _A * (1 - _E2 / 4 - 3 * _E2 ** 2 / 64 - 5 * _E2 ** 3 / 256)

def to_wgs84(x, y):
    """(easting, northing) in EPSG:2180 -> (lat, lon) rounded to ~1 m."""
    mu = (y - _FN) / _K0 / _MU_D
    phi1 = (mu + (3 * _E1 / 2 - 27 * _E1 ** 3 / 32) * math.sin(2 * mu)
            + (21 * _E1 ** 2 / 16 - 55 * _E1 ** 4 / 32) * math.sin(4 * mu)
            + (151 * _E1 ** 3 / 96) * math.sin(6 * mu)
            + (1097 * _E1 ** 4 / 512) * math.sin(8 * mu))
    sin1, cos1, tan1 = math.sin(phi1), math.cos(phi1), math.tan(phi1)
    c1 = _EP2 * cos1 ** 2
    t1 = tan1 ** 2
    n1 = _A / math.sqrt(1 - _E2 * sin1 ** 2)
    r1 = _A * (1 - _E2) / (1 - _E2 * sin1 ** 2) ** 1.5
    d = (x - _FE) / (n1 * _K0)
    lat = phi1 - (n1 * tan1 / r1) * (
        d ** 2 / 2
        - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * _EP2) * d ** 4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * _EP2 - 3 * c1 ** 2) * d ** 6 / 720)
    lon = _LON0 + (d - (1 + 2 * t1 + c1) * d ** 3 / 6
                   + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * _EP2 + 24 * t1 ** 2) * d ** 5 / 120) / cos1
    return round(math.degrees(lat), 5), round(math.degrees(lon), 5)

def load(path):
    try:
        return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    except Exception:
        return {}

def save(path, cache):
    p = pathlib.Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    os.replace(tmp, p)

def street_name(value):
    return STREET_WORD.sub("", value or "").strip()

def _key(locality, street=None, teryt_prefix=None):
    k = _fold(locality)
    if street:
        k = f"{k}|{_fold(street)}"
    return f"{teryt_prefix}|{k}" if teryt_prefix else k

def _stale(entry, today):
    if entry.get("ll") is not None:
        return False
    try:
        age = (dt.date.fromisoformat(today)
               - dt.date.fromisoformat(entry.get("d", "1970-01-01"))).days
    except ValueError:
        return True
    return age >= RETRY_DAYS

def _lookup(session, locality, street, today, teryt_prefix=None):
    """One UUG call -> cache entry. Point precision: street when UUG actually
    matched the street, town when it fell back to the city centroid.

    ``GetAddress`` numbers all candidates under ``results``.  Candidate 1 is
    merely the service's first textual match, not necessarily the requested
    voivodeship, so choose by the canonical TERYT prefix before using a point.
    """
    addr = f"{locality}, {street}" if street else locality
    r = session.get(UUG, params={"request": "GetAddress", "address": addr},
                    headers=HEADERS, timeout=20)
    r.raise_for_status()
    document = r.json()
    if "results" not in document:
        raise ValueError("UUG response has no results field")
    results = document["results"] or {}
    if isinstance(results, dict):
        candidates = list(results.values())
    elif isinstance(results, list):
        candidates = results
    else:
        candidates = []
    candidates = [candidate for candidate in candidates
                  if isinstance(candidate, dict)]
    if teryt_prefix:
        candidates = [candidate for candidate in candidates
                      if str(candidate.get("teryt") or "").startswith(
                          str(teryt_prefix))]
    res = candidates[0] if candidates else None
    if not res:
        return {"ll": None, "d": today}
    lat, lon = to_wgs84(float(res["x"]), float(res["y"]))
    entry = {"ll": [lat, lon],
             "p": "s" if street and res.get("street") else "t",
             "d": today}
    if res.get("teryt") is not None:
        entry["teryt"] = str(res["teryt"])
    return entry

def _failure_reason(error):
    return f"{type(error).__name__}: {error}"[:400]

def _service_answers(session, today):
    try:
        return _lookup(session, CONTROL_TOWN, None, today)["ll"] is not None
    except Exception:
        return False

def _fill_cache(keys, raw, cache, session, today, delay, log, teryt_prefix,
                budget_s, max_consecutive_failures, clock):
    started = clock()
    new = failed = consecutive_failures = 0
    last_failure = None
    for k in keys:
        if budget_s is not None and clock() - started >= budget_s:
            log(f"  geo: stopped early, {budget_s:g}s time budget used; "
                f"{len(keys) - new - failed} planned lookups left for next run")
            break
        try:
            cache[k] = _lookup(session, *raw[k], today,
                               teryt_prefix=teryt_prefix)
        except Exception as error:
            failed += 1
            consecutive_failures += 1
            last_failure = _failure_reason(error)
            if consecutive_failures >= max_consecutive_failures:
                if _service_answers(session, today):
                    log(f"  geo: {consecutive_failures} addresses in a row failed "
                        f"but {CONTROL_TOWN} was found; continuing")
                    consecutive_failures = 0
                    time.sleep(delay)
                    continue
                log(f"  geo: stopped early, {consecutive_failures} consecutive "
                    f"UUG failures; {len(keys) - new - failed} planned lookups "
                    "left for next run")
                break
        else:
            new += 1
            consecutive_failures = 0
        time.sleep(delay)
    if last_failure:
        log(f"  geo: last UUG failure: {last_failure}")
    return new, failed

def attach(listings, cache, session, today=None, max_new=500, delay=DELAY,
           log=print, teryt_prefix=None, budget_s=BUDGET_S,
           max_consecutive_failures=MAX_CONSECUTIVE_FAILURES,
           clock=time.monotonic):
    """Set ll/llp on listings in place; grow the cache within ``max_new`` attempts.

    Production callers pass the canonical two-digit ``teryt_prefix``; omitting
    it is retained only for standalone/backwards-compatible use.
    Returns (new_lookups, located_listings)."""
    today = today or dt.date.today().isoformat()

    towns = Counter()
    streets = Counter()
    raw = {}
    for l in listings:
        loc = (l.get("locality") or "").strip()
        if not loc or not _fold(loc):
            continue
        towns[_key(loc, teryt_prefix=teryt_prefix)] += 1
        raw.setdefault(_key(loc, teryt_prefix=teryt_prefix), (loc, None))
        st = street_name(l.get("street"))
        if st and _fold(st):
            k = _key(loc, st, teryt_prefix)
            streets[k] += 1
            raw.setdefault(k, (loc, st))

    wanted = [k for k, _ in towns.most_common()] + [k for k, _ in streets.most_common()]
    pending = [k for k in wanted
               if k not in cache or _stale(cache[k], today)]
    new, failed = _fill_cache(pending[:max_new], raw, cache, session, today,
                              delay, log, teryt_prefix, budget_s,
                              max_consecutive_failures, clock)

    located = 0
    for l in listings:
        loc = (l.get("locality") or "").strip()
        if not loc:
            continue
        st = street_name(l.get("street"))
        hit = None
        if st:
            hit = cache.get(_key(loc, st, teryt_prefix))
        if not hit or hit.get("ll") is None:
            hit = cache.get(_key(loc, teryt_prefix=teryt_prefix))
        if hit and hit.get("ll") is not None:
            l["ll"] = hit["ll"]
            l["llp"] = hit.get("p", "t")
            located += 1
    log(f"  geo: {located}/{len(listings)} listings located "
        f"({new} new UUG lookups, {failed} failed, cache {len(cache)})")
    return new, located
