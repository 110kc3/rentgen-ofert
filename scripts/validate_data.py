"""Validate one generated regional dataset and publish a CI run summary.

Run after ``python -m scraper.main`` and before the data branch is pushed:

    python -m scripts.validate_data site/data/slaskie \
        --previous-meta /tmp/previous-meta-slaskie.json

Every JSON/JSON.GZ file is parsed. The dashboard manifest, index and detail
shards are checked as one atomic payload so a green scrape cannot publish a
missing, stale or mis-sharded file.
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import json
import os
import pathlib
import sys

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scraper import payload

class DataValidationError(ValueError):
    pass

SOURCE_HEALTH_VALUES = frozenset({"healthy", "partial", "blocked", "unknown"})
UNAVAILABLE_SOURCE_STATUSES = frozenset({"blocked", "unknown"})
SOURCE_VOLUME_BASELINE = 100
SOURCE_DECLINE_WARNING_RATIO = 0.8
TOWN_SHARE_HEALTHY = 0.8
TOWN_SHARE_COLLAPSED = 0.5
HISTORY_SIZE_WARNING_BYTES = 85_000_000

def _read_json(path: pathlib.Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError) as exc:
        raise DataValidationError(f"invalid JSON: {path}: {exc}") from exc

def _read_gzip_json(path: pathlib.Path):
    try:
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, UnicodeError, ValueError) as exc:
        raise DataValidationError(f"invalid gzip JSON: {path}: {exc}") from exc

def _require(condition, message):
    if not condition:
        raise DataValidationError(message)

def _number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)

def _human_bytes(size: int) -> str:
    value = float(size)
    for unit in ("B", "KiB", "MiB", "GiB"):
        if value < 1024 or unit == "GiB":
            return f"{value:.1f} {unit}"
        value /= 1024
    return f"{size} B"

def _source_transition(regression: dict) -> str:
    transition = (
        f"{regression['source']} "
        f"{regression['previous_status']}/{regression['previous_current']:,} -> "
        f"{regression['current_status']}/{regression['current_current']:,}"
    )
    if regression.get("reason") == "volume":
        transition += " (more than 50% fewer current offers)"
    return transition

def _source_decline(decline: dict) -> str:
    kept = 100 * decline["current_current"] / decline["previous_current"]
    return (f"{decline['source']} {decline['previous_current']:,} -> "
            f"{decline['current_current']:,} ({kept:.0f}% kept)")

def _declined(previous_current: int, current_current: int) -> bool:
    return (previous_current >= SOURCE_VOLUME_BASELINE
            and current_current < previous_current * SOURCE_DECLINE_WARNING_RATIO)

def validate_source_continuity(current_sources: dict, previous_meta=None,
                               *, allow_regression: bool = False) -> dict:
    """Reject unavailable contributors and abrupt source/type volume collapse.

    A missing source is equivalent to an unknown source with zero current rows.
    A previous source or source/type with at least 100 current offers must retain
    at least half. Portal totals and self-reported health cannot waive this gate.
    Sources already unavailable, and first publications, establish no baseline.
    """
    result = {
        "has_previous": previous_meta is not None,
        "checked": 0,
        "override": bool(allow_regression),
        "regressions": [],
        "declines": [],
    }
    if previous_meta is None:
        return result

    _require(isinstance(previous_meta, dict),
             "previous meta.json must contain an object")
    previous_coverage = previous_meta.get("coverage")
    _require(isinstance(previous_coverage, dict),
             "previous meta.coverage must be an object")
    previous_sources = previous_coverage.get("by_source")
    _require(isinstance(previous_sources, dict) and previous_sources,
             "previous meta.coverage.by_source must be a non-empty object")
    _require(isinstance(current_sources, dict),
             "current meta.coverage.by_source must be an object")

    regressions = []
    declines = []

    def compare(name, previous, current):
        _require(isinstance(previous, dict),
                 f"previous coverage source {name} must be an object")
        previous_status = previous.get("status")
        previous_current = previous.get("current")
        _require(previous_status in SOURCE_HEALTH_VALUES,
                 f"previous coverage source {name} has invalid health")
        _require(isinstance(previous_current, int)
                 and not isinstance(previous_current, bool)
                 and previous_current >= 0,
                 f"previous coverage source {name}.current must be a "
                 "non-negative integer")
        if (previous_current == 0
                or previous_status in UNAVAILABLE_SOURCE_STATUSES):
            return False
        if isinstance(current, dict):
            current_status = current.get("status", "unknown")
            current_current = current.get("current", 0)
        else:
            current_status = "unknown"
            current_current = 0
        _require(current_status in SOURCE_HEALTH_VALUES,
                 f"current coverage source {name} has invalid health")
        _require(isinstance(current_current, int)
                 and not isinstance(current_current, bool)
                 and current_current >= 0,
                 f"current coverage source {name}.current must be a "
                 "non-negative integer")
        unavailable = (current_status in UNAVAILABLE_SOURCE_STATUSES
                       or current_current == 0)
        collapsed = (previous_current >= SOURCE_VOLUME_BASELINE
                     and current_current * 2 < previous_current)
        if unavailable or collapsed:
            regressions.append({
                "source": name,
                "previous_status": previous_status,
                "previous_current": previous_current,
                "current_status": current_status,
                "current_current": current_current,
                "reason": "unavailable" if unavailable else "volume",
            })
        elif _declined(previous_current, current_current):
            declines.append({
                "source": name,
                "previous_current": previous_current,
                "current_current": current_current,
            })
        return True

    for name, previous in sorted(previous_sources.items()):
        current = current_sources.get(name)
        if not compare(name, previous, current):
            continue
        result["checked"] += 1
        previous_types = previous.get("types", {})
        _require(isinstance(previous_types, dict),
                 f"previous coverage source {name}.types must be an object")
        current_types = current.get("types", {}) if isinstance(current, dict) else {}
        _require(isinstance(current_types, dict),
                 f"current coverage source {name}.types must be an object")
        for typ, previous_type in sorted(previous_types.items()):
            compare(f"{name}/{typ}", previous_type, current_types.get(typ))

    result["regressions"] = regressions
    result["declines"] = declines
    if regressions and not allow_regression:
        transitions = "; ".join(
            _source_transition(item) for item in regressions
        )
        raise DataValidationError(
            "source continuity regression: " + transitions
            + "; refusing to replace a contributing source "
            "(use --allow-source-regression only for an intentional reset)"
        )
    return result

def _town_share(towns, source):
    counts = (towns or {}).get(source) or {}
    current = counts.get("current") or 0
    return counts["with_town"] / current if current >= SOURCE_VOLUME_BASELINE else None

def validate_town_share(meta, previous_meta=None, *, allow_regression=False) -> dict:
    """Reject a source that stops naming towns; report one that never recovered.

    Shares describe the ads of this scrape, not older cards. Only a source that
    was healthy in the previous publication can block, so a source that is
    already without towns, or metadata without shares, gives a warning at most.
    """
    towns = meta.get("towns")
    _require(towns is None or isinstance(towns, dict), "meta.towns must be an object")
    previous = (previous_meta or {}).get("towns")
    low = {}
    for source, counts in sorted((towns or {}).items()):
        _require(isinstance(counts, dict) and type(counts.get("current")) is int
                 and type(counts.get("with_town")) is int
                 and 0 <= counts["with_town"] <= counts["current"],
                 f"meta.towns.{source} has invalid counts")
        share = _town_share(towns, source)
        if share is None or share >= TOWN_SHARE_HEALTHY:
            continue
        low[source] = share
        before = _town_share(previous, source)
        _require(allow_regression or share >= TOWN_SHARE_COLLAPSED
                 or before is None or before < TOWN_SHARE_HEALTHY,
                 f"{source} ads with a town fell from {before or 0:.0%} to {share:.0%}")
    return low

def _town_warning(low):
    return "; ".join(f"{source} {share:.0%}" for source, share in low.items())

def validate_rcn(meta, stats, previous=None):
    """Fail closed on lost RCN evidence, independently of portal overrides."""
    health = meta.get("rcn_health")
    previous = previous or {}
    if previous.get("rcn_health") is not None:
        _require(isinstance(health, dict), "RCN health metadata disappeared")
    if health is not None:
        _require(isinstance(health, dict), "RCN health must be an object")
        status = health.get("status")
        _require(status in ("healthy", "degraded", "disabled"),
                 "RCN snapshot unavailable; publication refused")
        if status != "disabled":
            counts = health.get("counts") or {}
            _require(all(type(counts.get(k)) is int and counts[k] > 0
                         for k in ("lokale", "budynki")),
                     "RCN snapshot layers must both be populated")
            try:
                age = (dt.date.fromisoformat(meta["updated"][:10])
                       - dt.date.fromisoformat(health["fetched"])).days
            except (TypeError, ValueError, KeyError):
                raise DataValidationError("RCN snapshot date is invalid") from None
            _require(age >= 0, "RCN snapshot date is in the future")
            _require(status != "healthy" or age < 7,
                     "RCN stale snapshot must report degraded health")
            _require(status != "degraded" or bool(health.get("error")),
                     "RCN degraded health requires a reason")
            _require(isinstance(meta.get("rcn"), dict), "RCN matching summary missing")
            _require(isinstance(stats, dict) and bool(stats.get("towns")),
                     "RCN benchmarks missing or empty")
            _require((meta.get("rcn_stats") or {}).get("towns") == len(stats["towns"]),
                     "RCN benchmark count does not match metadata")
            old_counts = (previous.get("rcn_health") or {}).get("counts") or {}
            for layer in ("lokale", "budynki"):
                _require(counts[layer] >= old_counts.get(layer, 0) * 0.8,
                         f"RCN {layer} snapshot count fell by more than 20%")
    metrics = (("rcn", "matched"), ("rcn_stats", "towns"),
               ("rcn_stats", "gap_pairs"), (None, "sold_confirmed"))
    for group, key in metrics:
        old = (previous.get(group) or {}) if group else previous
        new = (meta.get(group) or {}) if group else meta
        if old.get(key, 0) > 0:
            _require(new.get(key, 0) > 0,
                     f"RCN continuity regression: {key} disappeared")
    return health

def validate_data_dir(data_dir, *, previous_meta=None,
                      allow_source_regression: bool = False,
                      require_history: bool = True) -> dict:
    """Validate a pipeline tree, or its served copy without private history.

    Scrape workflows keep the strict default. Local storage rehearsal validates
    the public copy with the same payload/source/RCN checks, omitting only the
    requirement for the history file that Pages deliberately does not serve.
    """
    root = pathlib.Path(data_dir)
    _require(root.is_dir(), f"regional data directory does not exist: {root}")

    json_paths = sorted(root.rglob("*.json"))
    gzip_paths = sorted(root.rglob("*.json.gz"))
    _require(json_paths, f"no JSON files found under {root}")
    parsed = {path: _read_json(path) for path in json_paths}
    for path in gzip_paths:
        _read_gzip_json(path)

    manifest_path = root / "manifest.json"
    index_path = root / "index.json"
    meta_path = root / "meta.json"
    archive_path = root / "archive.json"
    stats_path = root / "stats.json"
    history_path = root / "history.json.gz"
    for required in (manifest_path, index_path, meta_path,
                     archive_path, stats_path):
        _require(required in parsed, f"missing generated file: {required}")
    _require(not require_history or history_path in gzip_paths,
             f"missing generated file: {history_path}")

    manifest = parsed[manifest_path]
    index = parsed[index_path]
    meta = parsed[meta_path]
    _require(isinstance(manifest, dict), "manifest.json must contain an object")
    schema = manifest.get("schema", 1)
    _require(type(schema) is int and schema in (1, 2, 3), f"unsupported manifest schema: {schema}")
    if schema == 3:
        _require(isinstance(index, dict) and isinstance(parsed[archive_path], dict),
                 "schema 3 indexes must be column tables")
        try:
            index = payload.unpack_rows(index)
            archive = payload.unpack_rows(parsed[archive_path])
        except ValueError as exc:
            raise DataValidationError(str(exc)) from exc
    else:
        _require(isinstance(index, list), "index.json must contain an array")
        _require(isinstance(parsed[archive_path], list), "archive.json must contain an array")
        archive = parsed[archive_path]
    _require(isinstance(meta, dict), "meta.json must contain an object")
    _require(isinstance(parsed[stats_path], dict),
             "stats.json must contain an object")

    shards = manifest.get("shards")
    count = manifest.get("count")
    version = manifest.get("v")
    _require(isinstance(shards, int) and shards > 0,
             "manifest.shards must be a positive integer")
    _require(isinstance(count, int) and count >= 0,
             "manifest.count must be a non-negative integer")
    _require(isinstance(version, str) and version,
             "manifest.v must be a non-empty string")
    _require(len(index) == count,
             f"manifest count {count} != index rows {len(index)}")

    expected_shards = {root / "d" / f"{i:02d}.json" for i in range(shards)}
    actual_shards = set((root / "d").glob("*.json")) if (root / "d").is_dir() else set()
    missing = sorted(str(path.relative_to(root)) for path in expected_shards - actual_shards)
    extra = sorted(str(path.relative_to(root)) for path in actual_shards - expected_shards)
    _require(not missing, f"missing detail shard(s): {', '.join(missing)}")
    _require(not extra, f"unexpected detail shard(s): {', '.join(extra)}")

    index_urls = set()
    for number, row in enumerate(index):
        _require(isinstance(row, dict), f"index row {number} is not an object")
        url = row.get("url")
        _require(isinstance(url, str) and url,
                 f"index row {number} has no URL")
        _require(url not in index_urls, f"duplicate index URL: {url}")
        index_urls.add(url)

    detail_urls = set()
    for shard_path in sorted(expected_shards):
        shard = parsed.get(shard_path)
        if shard is None:
            shard = _read_json(shard_path)
        _require(isinstance(shard, dict),
                 f"detail shard {shard_path.name} must contain an object")
        shard_number = int(shard_path.stem)
        for url, detail in shard.items():
            _require(url in index_urls,
                     f"detail URL is absent from index: {url}")
            _require(url not in detail_urls,
                     f"detail URL occurs in multiple shards: {url}")
            _require(payload.shard_of(url, shards) == shard_number,
                     f"detail URL is in the wrong shard: {url}")
            _require(isinstance(detail, dict),
                     f"detail for {url} must be an object")
            detail_urls.add(url)

    archive_shards = set()
    if schema == 3:
        _require(detail_urls == index_urls, "missing current detail record(s)")
        info = manifest.get("archive")
        _require(isinstance(info, dict), "manifest.archive must be an object")
        n = info.get("shards")
        _require(type(n) is int and n > 0, "manifest.archive.shards must be positive")
        _require(type(info.get("count")) is int and info["count"] == len(archive),
                 "manifest archive count mismatch")
        _require(meta.get("archive") == len(archive), "meta archive count mismatch")
        _require(meta.get("sold_confirmed") == sum(bool(row.get("sold")) for row in archive),
                 "meta sold count mismatch")
        keys = [row.get("detail_key") for row in archive]
        _require(all(isinstance(key, str) and key for key in keys), "missing archive detail key")
        _require(len(set(keys)) == len(keys), "duplicate archive detail key")
        indexed = {row["detail_key"]: row for row in archive}
        archive_shards = {root / "a" / f"{i:02d}.json" for i in range(n)}
        actual = set((root / "a").glob("*.json"))
        _require(actual == archive_shards, "missing or unexpected archive detail shard(s)")
        seen = set()
        for path in sorted(archive_shards):
            shard = parsed[path]
            _require(isinstance(shard, dict), "archive detail shard must be an object")
            for key, detail in shard.items():
                _require(key in indexed and key not in seen, "unexpected archive detail key")
                _require(payload.shard_of(key, n) == int(path.stem), "archive detail in wrong shard")
                _require(isinstance(detail, dict), "archive detail must be an object")
                for field, summary_field in (("timeline", "tl_n"), ("photo_urls", "ph_n")):
                    values = detail.get(field)
                    _require(values is None or isinstance(values, list),
                             f"archive {field} must be an array")
                    _require(len(values or []) == indexed[key].get(summary_field, 0),
                             "archive detail summary mismatch")
                seen.add(key)
        _require(seen == set(keys), "missing archive detail record(s)")
    index_bytes = index_path.read_bytes()
    if schema == 3:
        parts = [archive_path, *(root / "d" / f"{i:02d}.json" for i in range(shards)),
                 *(root / "a" / f"{i:02d}.json" for i in range(n))]
        expected_version = payload.content_version(index_bytes,
                            (path.read_bytes() for path in parts), schema=3)
    else:
        expected_version = (
            payload.content_version(index_bytes,
                                    ((root / "d" / f"{i:02d}.json").read_bytes()
                                     for i in range(shards)))
            if schema == 2 else hashlib.sha1(index_bytes).hexdigest()[:10]
        )
    _require(version == expected_version,
             f"manifest version {version} != payload hash {expected_version}")

    _require(meta.get("count") == count,
             f"meta count {meta.get('count')} != manifest count {count}")
    _require(isinstance(meta.get("raw"), int) and meta["raw"] >= count,
             "meta.raw must be an integer at least as large as meta.count")
    by_type = meta.get("by_type")
    _require(isinstance(by_type, dict) and by_type,
             "meta.by_type must be a non-empty object")
    _require(all(isinstance(v, int) and not isinstance(v, bool) and v >= 0
                 for v in by_type.values()),
             "meta.by_type values must be non-negative integers")
    _require(sum(by_type.values()) == count,
             "meta.by_type does not add up to meta.count")
    coverage = meta.get("coverage")
    _require(isinstance(coverage, dict), "meta.coverage must be an object")
    _require(coverage.get("schema") == 2,
             "meta.coverage.schema must be 2")
    _require(coverage.get("status") in SOURCE_HEALTH_VALUES,
             "meta.coverage.status is invalid")
    _require(meta.get("health") == coverage.get("status"),
             "meta.health does not match coverage.status")
    sources = coverage.get("by_source")
    _require(isinstance(sources, dict) and sources,
             "meta.coverage.by_source must be a non-empty object")
    for name, source in sources.items():
        _require(isinstance(source, dict),
                 f"coverage source {name} must be an object")
        _require(source.get("status") in SOURCE_HEALTH_VALUES,
                 f"coverage source {name} has invalid health")
        for field in ("current", "served_unique"):
            value = source.get(field)
            _require(isinstance(value, int) and not isinstance(value, bool)
                     and value >= 0,
                     f"coverage source {name}.{field} must be a non-negative integer")

    runtime = meta.get("runtime")
    _require(isinstance(runtime, dict), "meta.runtime must be an object")
    _require(_number(runtime.get("seconds")) and runtime["seconds"] >= 0,
             "meta.runtime.seconds must be a non-negative number")
    phases = runtime.get("phases")
    _require(isinstance(phases, dict) and phases,
             "meta.runtime.phases must be a non-empty object")
    _require(all(_number(value) and value >= 0 for value in phases.values()),
             "meta.runtime phase values must be non-negative numbers")
    _require(phases.get("total") == runtime["seconds"],
             "meta.runtime.phases.total must match meta.runtime.seconds")

    photos = meta.get("photos")
    _require(isinstance(photos, dict), "meta.photos must be an object")
    _require(photos.get("schema") == 3, "meta.photos.schema must be 3")
    _require(isinstance(photos.get("enabled"), bool),
             "meta.photos.enabled must be a boolean")
    _require(isinstance(photos.get("listings"), int)
             and not isinstance(photos["listings"], bool)
             and photos["listings"] >= 0,
             "meta.photos.listings must be a non-negative integer")
    _require(isinstance(photos.get("heuristic_fallback_enabled"), bool),
             "meta.photos.heuristic_fallback_enabled must be a boolean")
    _require(photos["heuristic_fallback_enabled"] == (not photos["enabled"]),
             "meta.photos heuristic fallback must be disabled in photo mode")
    if photos["enabled"]:
        count_fields = (
            "critical", "history_only", "cache_hits", "fetched",
            "with_photos", "identified", "deferred",
            "critical_deferred", "history_deferred",
            "cover_cache_hits", "gallery_cache_hits",
            "cover_fetched", "gallery_fetched",
            "critical_with_photos", "critical_without_photos",
            "unresolved_size_groups", "unresolved_size_listings",
        )
        for field in count_fields:
            value = photos.get(field)
            _require(isinstance(value, int) and not isinstance(value, bool)
                     and value >= 0,
                     f"meta.photos.{field} must be a non-negative integer")
        _require(
            photos["critical"] + photos["history_only"]
            + photos["identified"] == photos["listings"],
            "meta.photos queue counts do not add up to listings",
        )
        _require(
            photos["cache_hits"] + photos["fetched"]
            + photos["identified"] + photos["deferred"]
            == photos["listings"],
            "meta.photos outcomes do not add up to listings",
        )
        _require(
            photos["cover_cache_hits"] + photos["gallery_cache_hits"]
            == photos["cache_hits"],
            "meta.photos cache scopes do not add up to cache_hits",
        )
        _require(
            photos["cover_fetched"] + photos["gallery_fetched"]
            == photos["fetched"],
            "meta.photos fetch scopes do not add up to fetched",
        )
        _require(photos["critical_deferred"] <= photos["critical"],
                 "meta.photos.critical_deferred exceeds critical")
        _require(
            photos["critical_with_photos"]
            + photos["critical_without_photos"]
            + photos["critical_deferred"] == photos["critical"],
            "meta.photos critical outcomes do not add up",
        )
        _require(photos["critical_with_photos"] <= photos["with_photos"],
                 "meta.photos.critical_with_photos exceeds with_photos")
        _require(
            photos["unresolved_size_listings"]
            <= photos["critical_without_photos"]
            + photos["critical_deferred"],
            "meta.photos unresolved listings exceed unresolved critical rows",
        )
        _require(
            (photos["unresolved_size_groups"] == 0
             and photos["unresolved_size_listings"] == 0)
            or (photos["unresolved_size_groups"] > 0
                and photos["unresolved_size_listings"]
                >= 2 * photos["unresolved_size_groups"]),
            "meta.photos unresolved size-group counts are inconsistent",
        )
        _require(
            photos["critical_deferred"] + photos["history_deferred"]
            == photos["deferred"],
            "meta.photos deferred counts do not add up",
        )
        _require(photos["with_photos"]
                 <= photos["cache_hits"] + photos["fetched"],
                 "meta.photos.with_photos exceeds attempted/cache outcomes")
        backlog = photos.get("backlog")
        _require(isinstance(backlog, dict),
                 "meta.photos.backlog must be an object")
        _require(isinstance(backlog.get("count"), int)
                 and not isinstance(backlog["count"], bool)
                 and 0 <= backlog["count"] <= photos["deferred"],
                 "meta.photos.backlog.count is invalid")
        _require(isinstance(backlog.get("age_days"), int)
                 and not isinstance(backlog["age_days"], bool)
                 and backlog["age_days"] >= 0,
                 "meta.photos.backlog.age_days must be a non-negative integer")
        oldest = backlog.get("oldest")
        _require((backlog["count"] == 0 and oldest is None)
                 or (backlog["count"] > 0
                     and isinstance(oldest, str) and oldest),
                 "meta.photos.backlog.oldest does not match its count")

    all_files = [path for path in root.rglob("*") if path.is_file()]
    generated_bytes = sum(path.stat().st_size for path in all_files)
    published_bytes = sum(path.stat().st_size for path in all_files
                          if path.name != "history.json.gz")
    summary = {
        "region": root.name,
        "count": count,
        "raw": int(meta.get("raw") or 0),
        "health": meta.get("health"),
        "json_files": len(json_paths) + len(gzip_paths),
        "shards": shards,
        "detail_records": len(detail_urls),
        "generated_bytes": generated_bytes,
        "published_bytes": published_bytes,
        "runtime": runtime,
        "photos": photos,
        "sources": sources,
    }
    summary["continuity"] = validate_source_continuity(
        sources,
        previous_meta,
        allow_regression=allow_source_regression,
    )
    summary["low_town_share"] = validate_town_share(
        meta, previous_meta, allow_regression=allow_source_regression)
    summary["history_bytes"] = (history_path.stat().st_size
                                if history_path.exists() else 0)
    summary["rcn_health"] = validate_rcn(
        meta, parsed.get(root / "rcnstats.json"), previous_meta)
    return summary

def _history_size_warning(size):
    return (f"history.json.gz is {size / 1e6:.1f} MB; GitHub rejects files above "
            "100 MB (docs/HISTORY_FORMAT.md)")

def github_summary(summary: dict) -> str:
    lines = [
        f"## Dataset: {summary['region']}",
        "",
        (f"**{summary['count']:,} properties** from {summary['raw']:,} raw rows · "
         f"health **{summary['health']}** · "
         f"{_human_bytes(summary['published_bytes'])} published "
         f"({_human_bytes(summary['generated_bytes'])} including pipeline history) · "
         f"{summary['json_files']} JSON files validated"),
        "",
        "| Source | Health | Current | Served | Coverage |",
        "|---|---:|---:|---:|---:|",
    ]
    for name, source in sorted(summary["sources"].items()):
        pct = f"{source['pct']:.1f}%" if source.get("pct") is not None else "—"
        lines.append(
            f"| {name} | {source.get('status', 'unknown')} | "
            f"{int(source.get('current') or 0):,} | "
            f"{int(source.get('served_unique') or 0):,} | {pct} |")
    for name, source in sorted(summary["sources"].items()):
        archive = source.get("archive_harvest")
        if not archive:
            continue
        detail = [archive.get("mode", "unknown"),
                  f"recorded refresh {archive.get('refreshed') or 'none'}"]
        if "pending" in archive:
            detail.extend([f"{archive['pending']:,} partitions pending",
                           f"{archive.get('cycle_records', 0):,} cycle records"])
        if "seconds" in archive:
            detail.append(f"{archive['seconds']:.1f}s / "
                          f"{archive.get('budget_seconds', 0):.1f}s budget")
        reason = {
            "rate_limited": "paused after HTTP 429; cursor retained for next run",
            "errors": "paused after request errors; failed cursors retained",
            "budget": "maintenance budget reached; resumes next run",
            "complete": "cycle complete",
        }.get(archive.get("stop_reason"))
        if reason:
            detail.append(reason)
        if archive.get("failed_requests"):
            detail.append(f"{archive['failed_requests']:,} failed request(s)")
        lines.extend(["", f"**Archive maintenance ({name}):** " + "; ".join(detail) + "."])
    continuity = summary.get("continuity")
    rcn_health = summary.get("rcn_health")
    if rcn_health:
        counts = rcn_health.get("counts") or {}
        lines.extend(["", f"**RCN:** {rcn_health['status']}; snapshot "
                      f"{rcn_health.get('fetched') or 'none'}; "
                      f"{counts.get('lokale', 0):,} flats / "
                      f"{counts.get('budynki', 0):,} buildings."])
    if continuity:
        regressions = continuity["regressions"]
        if not continuity["has_previous"]:
            continuity_line = "first publication; no prior baseline"
        elif regressions:
            transitions = "; ".join(
                _source_transition(item) for item in regressions
            )
            continuity_line = f"operator override accepted ({transitions})"
        else:
            continuity_line = (
                f"{continuity['checked']} prior contributing source(s) retained"
            )
            if continuity["override"]:
                continuity_line += "; operator override enabled"
        lines.extend(["", f"**Source continuity:** {continuity_line}."])
        declines = continuity.get("declines") or []
        if declines:
            lines.extend(["", "**Source decline warning:** "
                          + "; ".join(_source_decline(d) for d in declines)
                          + " (below 80% of the previous publication)."])
    if summary.get("low_town_share"):
        lines.extend(["", "**Town warning:** ads that name a town: "
                      + _town_warning(summary["low_town_share"]) + "."])
    if summary.get("history_bytes", 0) >= HISTORY_SIZE_WARNING_BYTES:
        lines.extend(["", _history_size_warning(summary["history_bytes"])])
    lines.extend(["", "| Phase | Time |", "|---|---:|"])
    for name, seconds in summary["runtime"]["phases"].items():
        lines.append(f"| {name} | {float(seconds):.1f}s |")
    photos = summary["photos"]
    if photos["enabled"]:
        backlog = photos["backlog"]
        lines.extend([
            "",
            (f"**Photo queue:** {photos['critical']:,} correctness-critical · "
             f"{photos['critical_with_photos']:,} critical with photos · "
             f"{photos['critical_without_photos']:,} critical without photos · "
             f"{photos['unresolved_size_groups']:,} unresolved size groups "
             f"({photos['unresolved_size_listings']:,} listings; kept separate) · "
             f"{photos['history_only']:,} history-only · "
             f"{photos['cache_hits']:,} cache hits "
             f"({photos['cover_cache_hits']:,} cover) · "
             f"{photos['fetched']:,} fetched "
             f"({photos['cover_fetched']:,} cover) · "
             f"{photos['deferred']:,} total deferred "
             f"({photos['critical_deferred']:,} critical) · "
             f"backlog {backlog['count']:,}, oldest "
             f"{backlog['oldest'] or '—'}"),
        ])
    lines.append("")
    return "\n".join(lines)

def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(
        description="Validate generated regional data before publication.")
    parser.add_argument("data_dir", help="site/data/<region> directory")
    parser.add_argument(
        "--previous-meta",
        help="prior publication's meta.json for source-continuity checks",
    )
    parser.add_argument(
        "--allow-source-regression",
        action="store_true",
        help="explicitly allow source/type outages or a loss of more than half its offers",
    )
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code)

    if args.allow_source_regression:
        print(
            "::warning::Source-continuity override enabled; a source/type outage "
            "or volume collapse may be published.",
            file=sys.stderr,
        )
    try:
        previous_meta = (_read_json(pathlib.Path(args.previous_meta))
                         if args.previous_meta else None)
        summary = validate_data_dir(
            args.data_dir,
            previous_meta=previous_meta,
            allow_source_regression=args.allow_source_regression,
        )
    except DataValidationError as exc:
        print(f"::error::{exc}", file=sys.stderr)
        return 1

    if summary["low_town_share"]:
        print("::warning::Ads that name a town: "
              + _town_warning(summary["low_town_share"]), file=sys.stderr)
    if summary["history_bytes"] >= HISTORY_SIZE_WARNING_BYTES:
        print("::warning::" + _history_size_warning(summary["history_bytes"]),
              file=sys.stderr)
    regressions = summary["continuity"]["regressions"]
    if regressions:
        transitions = "; ".join(
            _source_transition(item) for item in regressions
        )
        print(f"::warning::Source-continuity override accepted: {transitions}",
              file=sys.stderr)

    for decline in summary["continuity"]["declines"]:
        print(f"::warning::Source decline: {_source_decline(decline)}; below 80% "
              "of the previous publication but above the 50% refusal floor",
              file=sys.stderr)

    line = (f"Validated {summary['region']}: {summary['count']:,} properties, "
            f"health {summary['health']}, {summary['json_files']} JSON files, "
            f"{_human_bytes(summary['published_bytes'])} published")
    print(line)
    destination = os.environ.get("GITHUB_STEP_SUMMARY")
    if destination:
        with open(destination, "a", encoding="utf-8") as handle:
            handle.write(github_summary(summary))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
