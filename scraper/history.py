"""Persistent property history -> relist detection, price-over-time, lifecycle.

Agents often kill a listing and re-post the same flat under a fresh URL/date to
look "new". They almost always reuse the photos, so we fingerprint each property
by its gallery photo hashes and keep `site/data/history.json` across runs:

    [{ type, area, hashes:[...], first_seen, last_seen,
       observations:[{date, price, url, source, status?}],
       snapshot:{title,image,locality,district,street,rooms,floor,url,source,price},
       photo_urls:[...],          # gallery archive (portal CDN URLs)
       delisted: "YYYY-MM-DD",    # set by delist.sweep when the ad is confirmed gone
       sales:[{date,price,...}]   # set by rcn.match from notarial-deed data
    }]

Each run we match today's properties against that store (same type + ~area +
matching photos; photo-less listings fall back to URL identity so they don't
spawn a fresh record every run). A property whose photos we've seen before
under a *different* URL is flagged as relisted, and its earlier prices are
surfaced. History only grows forward (we can't see listings removed before the
tool first ran) — the RCN sale matcher fills in the deeper past.

On disk, schema 2 stores each record's observations as runs of days (see
docs/HISTORY_FORMAT.md); in memory they are always the plain list above.
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import os
import pathlib
from collections import defaultdict

from .normalize import same_photos
from .identity import compatible

MAX_HASHES = 10
MAX_PHOTO_URLS = 8
SNAPSHOT_FIELDS = ("title", "image", "locality", "district", "street",
                   "rooms", "floor", "plot_area", "url", "source", "price")

HISTORY_SCHEMA = 2
LEGACY_HISTORY_SCHEMA = 1

class HistoryFormatError(ValueError):
    pass

def _bucket(typ, area):
    return (typ, int(round(area))) if area is not None else (typ, None)

def observed_days(records) -> list:
    return sorted({o["date"] for r in records for o in r.get("observations") or []
                   if isinstance(o.get("date"), str)})

def pack_observations(observations, day_numbers):
    """Runs of [first day number, day count, offer positions], or None when an
    observation has no usable date. Equal offers on successive days share a run."""
    offers, positions, groups = [], {}, []
    for observation in observations:
        number = day_numbers.get(observation.get("date"))
        if number is None:
            return None
        offer = {k: v for k, v in observation.items() if k != "date"}
        identity = repr(offer)
        position = positions.get(identity)
        if position is None:
            position = positions[identity] = len(offers)
            offers.append(offer)
        if groups and groups[-1][0] == number:
            groups[-1][1].append(position)
        else:
            groups.append((number, [position]))
    runs = []
    for number, seen in groups:
        if runs and number == runs[-1][0] + runs[-1][1] and runs[-1][2] == seen:
            runs[-1][1] += 1
        else:
            runs.append([number, 1, seen])
    return {"offers": offers, "runs": runs}

def unpack_observations(observed, days):
    offers = observed["offers"]
    return [{"date": days[number], **offers[position]}
            for first, count, seen in observed["runs"]
            for number in range(first, first + count)
            for position in seen]

def pack_record(record, day_numbers):
    if not isinstance(record.get("observations"), list):
        return record
    observed = pack_observations(record["observations"], day_numbers)
    if observed is None:
        return record
    packed = {k: v for k, v in record.items() if k != "observations"}
    packed["observed"] = observed
    return packed

def unpack_record(record, days):
    if "observed" not in record:
        return record
    unpacked = {k: v for k, v in record.items() if k != "observed"}
    unpacked["observations"] = unpack_observations(record["observed"], days)
    return unpacked

def _records_from(document):
    if isinstance(document, list):
        return document
    if not isinstance(document, dict) or document.get("schema") != HISTORY_SCHEMA:
        raise HistoryFormatError("unsupported history format")
    return [unpack_record(record, document["days"]) for record in document["records"]]

def load(path) -> list:
    """Missing store = fresh start; a CORRUPT store must fail loudly.

    Swallowing a decode error here would silently restart history from zero and
    then save() would overwrite months of accumulated lifecycle data — recover
    the committed file (it lives on the `data` branch) instead.

    Both the legacy record list and schema 2 are read. A ``.gz`` path is read
    gzipped; a plain-JSON sibling left over from before the gzip switch is
    picked up once as a fallback."""
    p = pathlib.Path(path)
    try:
        if p.suffix == ".gz":
            try:
                with gzip.open(p, "rt", encoding="utf-8") as f:
                    document = json.load(f)
            except FileNotFoundError:
                legacy = p.with_name(p.name[:-3])
                document = json.loads(legacy.read_text(encoding="utf-8"))
        else:
            document = json.loads(p.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    return _records_from(document)

def _history_text(records, schema):
    if schema == LEGACY_HISTORY_SCHEMA:
        return json.dumps(records, ensure_ascii=False, indent=0)
    if schema != HISTORY_SCHEMA:
        raise HistoryFormatError(f"cannot write history schema {schema}")
    days = observed_days(records)
    day_numbers = {day: number for number, day in enumerate(days)}
    return json.dumps(
        {"schema": HISTORY_SCHEMA, "days": days,
         "records": [pack_record(record, day_numbers) for record in records]},
        ensure_ascii=False, separators=(",", ":"))

def save(path, records, schema=None):
    """Atomic write (temp file + rename): the store is tens of MB and a run
    killed mid-write must not leave a truncated file behind. `.gz` paths are
    written gzipped. ``RENTGEN_HISTORY_SCHEMA=1`` writes the legacy list."""
    if schema is None:
        schema = int(os.environ.get("RENTGEN_HISTORY_SCHEMA") or HISTORY_SCHEMA)
    p = pathlib.Path(path)
    tmp = p.with_name(p.name + ".tmp")
    payload = _history_text(records, schema)
    if p.suffix == ".gz":
        with gzip.open(tmp, "wt", encoding="utf-8") as f:
            f.write(payload)
    else:
        tmp.write_text(payload, encoding="utf-8")
    os.replace(tmp, p)

def _find(rec_index, typ, area, hashes, listing):
    if not hashes:
        return None
    buckets = [(typ, b) for b in (
        (int(round(area)) - 1, int(round(area)), int(round(area)) + 1) if area is not None else (None,))]
    for b in buckets:
        for r in rec_index.get(b, []):
            if not r.get("development"):
                identity = dict(r.get("snapshot") or {}, type=r.get("type"))
                if compatible(listing, identity) and same_photos(hashes, r.get("hashes", [])):
                    return r
    return None

def _url_index(records):
    idx = {}
    for r in records:
        for o in r.get("observations") or []:
            u = o.get("url")
            if u:
                idx[u] = r
    return idx

def _update_snapshot(rec, p):
    snap = rec.setdefault("snapshot", {})
    for f in SNAPSHOT_FIELDS:
        v = p.get(f)
        if v not in (None, ""):
            snap[f] = v

def _merge_photo_urls(rec, urls):
    if not urls:
        return
    have = rec.setdefault("photo_urls", [])
    for u in urls:
        if u not in have and len(have) < MAX_PHOTO_URLS:
            have.append(u)

def _observe(rec, p, today, status=None):
    """Keep the latest daily observation per URL and lifecycle status.

    A second scrape updates that day's price rather than silently discarding
    it. Live and archived evidence remain distinct; repeats are idempotent.
    """
    url = p.get("url")
    existing = next((o for o in rec["observations"]
                     if o.get("date") == today and o.get("url") == url
                     and o.get("status") == status), None)
    if existing is not None:
        existing.update(price=p.get("price"), source=p.get("source"))
    else:
        obs = {"date": today, "price": p.get("price"), "url": url,
               "source": p.get("source")}
        if status:
            obs["status"] = status
        rec["observations"].append(obs)
    rec["last_seen"] = max(rec.get("last_seen") or "", today)

def _match_or_create(records, index, url_idx, p, today):
    hashes = p.get("phashes") or []
    typ, area = p.get("type"), p.get("area")
    rec = None if p.get("development") else _find(index, typ, area, hashes, p)
    if rec is None and p.get("url"):
        cand = url_idx.get(p["url"])
        if cand is not None and (not hashes or not cand.get("hashes")
                                 or same_photos(hashes, cand["hashes"])):
            rec = cand
    if rec is None:
        rec = {"type": typ, "area": area, "hashes": list(hashes[:MAX_HASHES]),
               "first_seen": today, "observations": []}
        records.append(rec)
        index[_bucket(typ, area)].append(rec)
    else:
        for h in hashes:
            if h not in rec["hashes"]:
                rec["hashes"].append(h)
        rec["hashes"] = rec["hashes"][:MAX_HASHES]
    if p.get("url"):
        url_idx[p["url"]] = rec
    return rec

def compact(records) -> list:
    """Merge duplicate records that share a listing URL.

    Before the URL-fallback fix, photo-less listings spawned a fresh record on
    every run — same URL, one observation each. Fold each group into the record
    that knows most (has photo hashes, else the oldest), unioning observations.
    """
    by_url = defaultdict(list)
    for r in records:
        for o in r.get("observations") or []:
            if o.get("url"):
                by_url[o["url"]].append(r)

    merged = set()
    for url, group in by_url.items():
        seen_ids = set()
        uniq = []
        for r in group:
            if id(r) not in seen_ids and id(r) not in merged:
                seen_ids.add(id(r))
                uniq.append(r)
        group = uniq
        if len(group) < 2:
            continue
        hashed = [r for r in group if r.get("hashes")]
        if len(hashed) > 1:
            continue
        keep = hashed[0] if hashed else min(group, key=lambda r: r.get("first_seen") or "9999")
        for r in group:
            if r is keep or id(r) in merged:
                continue
            for o in r.get("observations") or []:
                if not any(x.get("date") == o.get("date") and x.get("url") == o.get("url")
                           and x.get("status") == o.get("status")
                           for x in keep["observations"]):
                    keep["observations"].append(o)
            for u in r.get("photo_urls") or []:
                if u not in keep.setdefault("photo_urls", []):
                    keep["photo_urls"].append(u)
            snap = keep.setdefault("snapshot", {})
            for k, v in (r.get("snapshot") or {}).items():
                snap.setdefault(k, v)
            keep["first_seen"] = min(keep.get("first_seen") or "9999",
                                     r.get("first_seen") or "9999")
            merged.add(id(r))
        keep["observations"].sort(key=lambda o: o.get("date") or "")
        keep["last_seen"] = max((o.get("date") or "" for o in keep["observations"]),
                                default=keep.get("first_seen") or "")
    return [r for r in records if id(r) not in merged]

def update(properties, records, today: str):
    """Match `properties` to `records`, append today's observations, and enrich
    each property in place with first_seen / relisted / prev_price /
    price_history / timeline / photo_urls / sales."""
    index = defaultdict(list)
    for r in records:
        index[_bucket(r.get("type"), r.get("area"))].append(r)
    url_idx = _url_index(records)

    for p in properties:
        rec = _match_or_create(records, index, url_idx, p, today)
        url = p.get("url")

        if p.get("development"):
            rec["development"] = True

        if rec.get("delisted"):
            del rec["delisted"]

        offer_obs = [o for o in (p.get("offers") or []) if o.get("url")]
        if not offer_obs:
            offer_obs = [{"url": url, "price": p.get("price"), "source": p.get("source")}]
        for o in offer_obs:
            _observe(rec, o, today)
            url_idx[o["url"]] = rec
        _update_snapshot(rec, p)
        _merge_photo_urls(rec, p.get("photo_urls"))

        obs = rec["observations"]
        pub = sorted((o.get("created") or "")[:10] for o in p.get("offers", []) if o.get("created"))
        p["first_seen"] = min([rec["first_seen"], *pub]) if pub else rec["first_seen"]
        current_urls = {o["url"] for o in offer_obs}
        relisted, earlier = False, []
        if not rec.get("development"):
            cur_first, gone_last = {}, {}
            for o in obs:
                u, d = o.get("url"), o.get("date") or ""
                if not u or o.get("status"):
                    continue
                if u in current_urls:
                    if d < cur_first.get(u, "9999"):
                        cur_first[u] = d
                elif d > gone_last.get(u, ""):
                    gone_last[u] = d
            newest_cur = max(cur_first.values(), default=today)
            relisted = any(d < newest_cur for d in gone_last.values())
            if relisted:
                earlier = [o for o in obs
                           if o.get("url") not in current_urls and not o.get("status")
                           and (o.get("date") or "") < newest_cur]
        p["relisted"] = relisted
        p["prev_price"] = next((o["price"] for o in reversed(earlier) if o.get("price")), None)
        by_date = {}
        for o in obs:
            d, pr = o.get("date"), o.get("price")
            if o.get("status") or not d or pr is None:
                continue
            if d not in by_date or pr < by_date[d]:
                by_date[d] = pr
        trail, last = [], object()
        for d in sorted(by_date):
            if by_date[d] != last:
                trail.append({"date": d, "price": by_date[d]})
                last = by_date[d]
        p["price_history"] = trail
        p["timeline"] = timeline(rec)
        p["photo_urls"] = (rec.get("photo_urls") or [])[:MAX_PHOTO_URLS]
        if rec.get("sales"):
            p["sales"] = rec["sales"]
        else:
            p.pop("sales", None)
        p["_rec"] = rec
    return records

def reenrich(properties):
    """Refresh timeline/sales on today's listings after a late pass (e.g. RCN
    matching) mutated their history records. Drops the transient _rec link."""
    for p in properties:
        rec = p.pop("_rec", None)
        if rec is None:
            continue
        p["timeline"] = timeline(rec)
        if rec.get("sales"):
            p["sales"] = rec["sales"]
        else:
            p.pop("sales", None)

def observe_archived(archived_listings, records, today: str):
    """Feed portal-archived ads (e.g. n-online 'Ogłoszenie archiwalne') into
    history. An archived ad is direct evidence the listing ended — if the
    property isn't live anywhere else, it's marked delisted immediately (no
    grace period, no URL check needed)."""
    index = defaultdict(list)
    for r in records:
        index[_bucket(r.get("type"), r.get("area"))].append(r)
    url_idx = _url_index(records)

    n = 0
    for p in archived_listings:
        rec = None
        if p.get("url") and p["url"] in url_idx:
            rec = url_idx[p["url"]]
        elif p.get("phashes") and not p.get("development"):
            rec = _find(index, p.get("type"), p.get("area"), p["phashes"], p)
        if rec is None:
            continue
        _observe(rec, p, today, status="archived")
        _update_snapshot(rec, p)
        if not rec.get("delisted"):
            live = [o for o in rec["observations"]
                    if o.get("date") == today and not o.get("status")]
            if not live:
                rec["delisted"] = today
        n += 1
    return n

def timeline(rec, max_events: int = 24) -> list:
    """Condensed chronological life of a property.

    Event kinds: sale_past (RCN deed before we knew it), listed (first sighting
    on a portal URL), price (price change on the same URL), relist (new URL for
    known photos), archived, delisted, sale (RCN deed after delisting).
    """
    events = []
    for s in rec.get("sales") or []:
        events.append({"date": s["date"],
                       "kind": "sale_past" if s.get("kind") == "past" else "sale",
                       "price": s.get("price"), "market": s.get("market"),
                       "confidence": s.get("confidence"),
                       "addr": s.get("addr"), "dz": s.get("dz")})
    live_obs = sorted((o for o in rec.get("observations") or []
                       if o.get("status") != "archived"),
                      key=lambda o: o.get("date") or "")
    live_dates = {}
    for o in live_obs:
        live_dates.setdefault(o.get("url"), set()).add(o.get("date"))
    seen_urls = set()
    last_price = {}
    archived_urls = set()
    for o in sorted(rec.get("observations") or [], key=lambda o: o.get("date") or ""):
        url, price, date = o.get("url"), o.get("price"), o.get("date")
        if o.get("status") == "archived":
            if url not in archived_urls:
                archived_urls.add(url)
                events.append({"date": date, "kind": "archived", "source": o.get("source"),
                               "url": url})
            continue
        archived_urls.discard(url)
        if url not in seen_urls:
            seen_urls.add(url)
            if len(seen_urls) == 1:
                kind = "listed"
            else:
                cross = any(date in live_dates.get(u, ()) for u in seen_urls if u != url)
                kind = "listed" if cross else "relist"
            events.append({"date": date, "kind": kind, "price": price,
                           "source": o.get("source"), "url": url})
        elif price is not None and last_price.get(url) is not None \
                and price != last_price.get(url):
            events.append({"date": date, "kind": "price", "price": price,
                           "source": o.get("source"), "url": url})
        if price is not None:
            last_price[url] = price
    if rec.get("delisted"):
        events.append({"date": rec["delisted"], "kind": "delisted"})
    events.sort(key=lambda e: (e.get("date") or "", e.get("kind") != "sale_past"))
    if len(events) > max_events:
        events = events[:2] + events[-(max_events - 2):]
    return events

def build_archive(records) -> list:
    """Cards for properties that left the market: snapshot + timeline + sales."""
    out = []
    for rec in records:
        if not rec.get("delisted") or rec.get("development"):
            continue
        snap = rec.get("snapshot") or {}
        sales = [s for s in rec.get("sales") or [] if s.get("kind") == "sold"]
        last_obs = max(rec.get("observations") or [{}],
                       key=lambda o: o.get("date") or "")
        out.append({
            "type": rec.get("type"), "area": rec.get("area"),
            "title": snap.get("title"), "image": snap.get("image"),
            "locality": snap.get("locality"), "district": snap.get("district"),
            "rooms": snap.get("rooms"),
            "url": snap.get("url") or last_obs.get("url"),
            "source": snap.get("source") or last_obs.get("source"),
            "price": last_obs.get("price") or snap.get("price"),
            "first_seen": rec.get("first_seen"),
            "delisted": rec.get("delisted"),
            "sold": sales[-1] if sales else None,
            "timeline": timeline(rec),
            "photo_urls": (rec.get("photo_urls") or [])[:MAX_PHOTO_URLS],
        })
    out.sort(key=lambda a: a.get("delisted") or "", reverse=True)
    return out
