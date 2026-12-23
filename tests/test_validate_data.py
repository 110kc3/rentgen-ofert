"""Generated regional-data gate (offline)."""
import gzip
import json
import hashlib

import pytest

from scraper import payload
from scripts import validate_data

def _dataset(tmp_path):
    listings = [
        {
            "title": "Flat", "type": "flat", "area": 50,
            "url": "https://example.test/flat/1", "source": "otodom",
            "offers": [{"source": "otodom", "url": "https://example.test/flat/1"}],
        },
        {
            "title": "House", "type": "house", "area": 120,
            "url": "https://example.test/house/2", "source": "gratka",
            "timeline": [{"date": "2026-08-24", "kind": "listed"}],
        },
    ]
    payload.build(listings, tmp_path, shards=4, log=lambda *a: None)
    coverage = {
        "schema": 2,
        "status": "partial",
        "by_source": {
            "otodom": {
                "status": "partial", "current": 1, "served_unique": 1,
                "pct": 72.7,
            },
            "gratka": {
                "status": "healthy", "current": 1, "served_unique": 1,
                "pct": 100.0,
            },
        },
        "issues": [], "truncated": [],
    }
    (tmp_path / "meta.json").write_text(json.dumps({
        "updated": "2026-08-24T10:00:00+00:00",
        "count": 2, "raw": 2, "by_type": {"flat": 1, "house": 1},
        "health": "partial", "coverage": coverage,
        "runtime": {
            "seconds": 12.5,
            "phases": {"scrape_otodom": 3.0, "write": 0.5, "total": 12.5},
        },
        "photos": {
            "schema": 3, "enabled": True, "listings": 2, "critical": 1,
            "heuristic_fallback_enabled": False,
            "history_only": 1, "cache_hits": 1, "fetched": 0,
            "cover_cache_hits": 1, "gallery_cache_hits": 0,
            "cover_fetched": 0, "gallery_fetched": 0,
            "with_photos": 1, "identified": 0, "deferred": 1,
            "critical_deferred": 0, "history_deferred": 1,
            "critical_with_photos": 1, "critical_without_photos": 0,
            "unresolved_size_groups": 0, "unresolved_size_listings": 0,
            "backlog": {"count": 1, "oldest": "2026-08-24", "age_days": 0},
        },
    }), encoding="utf-8")
    (tmp_path / "archive.json").write_text("[]", encoding="utf-8")
    (tmp_path / "stats.json").write_text("{}", encoding="utf-8")
    with gzip.open(tmp_path / "history.json.gz", "wt", encoding="utf-8") as handle:
        json.dump([], handle)
    return tmp_path

def _meta(root):
    return json.loads((root / "meta.json").read_text(encoding="utf-8"))

def _compact_dataset(root):
    _dataset(root)
    current = json.loads((root / "index.json").read_text())
    details = {}
    for path in (root / "d").glob("*.json"):
        details.update(json.loads(path.read_text()))
    current = [row | details.get(row["url"], {}) for row in current]
    archive = [{"url": "same", "type": "flat", "delisted": "2026-08-01",
                "timeline": [{"kind": "listed", "date": date}]} for date in ["2026-01-01", "2026-02-01"]]
    payload.build(current, root, archive=archive, shards=4, log=lambda *a: None)
    meta = _meta(root)
    meta.update(archive=2, sold_confirmed=0)
    (root / "meta.json").write_text(json.dumps(meta))
    return root

def test_validator_accepts_compact_current_and_lazy_archives(tmp_path):
    result = validate_data.validate_data_dir(_compact_dataset(tmp_path))
    assert result["count"] == 2 and result["detail_records"] == 2

def test_validator_rejects_partial_archive_publication(tmp_path):
    root = _compact_dataset(tmp_path)
    (root / "a/00.json").unlink()
    with pytest.raises(validate_data.DataValidationError, match="archive detail shard"):
        validate_data.validate_data_dir(root)

def test_archive_detail_only_change_invalidates_manifest(tmp_path):
    root = _compact_dataset(tmp_path)
    for path in sorted((root / "a").glob("*.json")):
        shard = json.loads(path.read_text())
        if shard:
            next(iter(shard.values()))["timeline"][0]["date"] = "2026-03-01"
            path.write_text(json.dumps(shard, separators=(",", ":")))
            break
    with pytest.raises(validate_data.DataValidationError, match="payload hash"):
        validate_data.validate_data_dir(root)

def test_archive_duplicate_detail_key_is_rejected(tmp_path):
    root = _compact_dataset(tmp_path)
    path = root / "archive.json"
    rows = payload.unpack_rows(json.loads(path.read_text()))
    rows[1]["detail_key"] = rows[0]["detail_key"]
    path.write_text(json.dumps(payload.pack_rows(rows)))
    with pytest.raises(validate_data.DataValidationError, match="duplicate archive detail key"):
        validate_data.validate_data_dir(root)

def test_archive_missing_record_is_rejected(tmp_path):
    root = _compact_dataset(tmp_path)
    for path in sorted((root / "a").glob("*.json")):
        shard = json.loads(path.read_text())
        if shard:
            shard.pop(next(iter(shard)))
            path.write_text(json.dumps(shard))
            break
    with pytest.raises(validate_data.DataValidationError, match="missing archive detail record"):
        validate_data.validate_data_dir(root)

@pytest.mark.parametrize("field", ["timeline", "photo_urls"])
def test_malformed_archive_detail_fields_are_rejected(tmp_path, field):
    root = _compact_dataset(tmp_path)
    for path in sorted((root / "a").glob("*.json")):
        shard = json.loads(path.read_text())
        if shard:
            next(iter(shard.values()))[field] = 42
            path.write_text(json.dumps(shard))
            break
    with pytest.raises(validate_data.DataValidationError, match="must be an array"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_checks_every_payload_part(tmp_path):
    root = _dataset(tmp_path)
    summary = validate_data.validate_data_dir(root)
    assert summary["count"] == 2 and summary["shards"] == 4
    assert summary["json_files"] == 10
    assert summary["detail_records"] == 2
    assert summary["generated_bytes"] > summary["published_bytes"]
    markdown = validate_data.github_summary(summary)
    assert "Dataset:" in markdown and "otodom" in markdown
    assert "scrape_otodom" in markdown and "published" in markdown
    assert "Photo queue" in markdown and "1 total deferred" in markdown
    assert "1 critical with photos" in markdown
    assert "0 critical without photos" in markdown
    assert "0 unresolved size groups" in markdown

def test_validator_accepts_legacy_manifest_during_regional_migration(tmp_path):
    root = _dataset(tmp_path)
    path = root / "manifest.json"
    manifest = json.loads(path.read_text())
    manifest.pop("schema")
    manifest["v"] = hashlib.sha1((root / "index.json").read_bytes()).hexdigest()[:10]
    path.write_text(json.dumps(manifest))
    assert validate_data.validate_data_dir(root)["count"] == 2

def test_validator_rejects_detail_changes_without_new_version(tmp_path):
    root = _dataset(tmp_path)
    url = "https://example.test/flat/1"
    path = root / "d" / f"{payload.shard_of(url, 4):02d}.json"
    shard = json.loads(path.read_text())
    shard[url]["street"] = "Lipowa"
    path.write_text(json.dumps(shard))
    with pytest.raises(validate_data.DataValidationError, match="payload hash"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_rejects_count_mismatch(tmp_path):
    root = _dataset(tmp_path)
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["count"] = 99
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(validate_data.DataValidationError, match="manifest count"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_rejects_a_missharded_detail(tmp_path):
    root = _dataset(tmp_path)
    url = "https://example.test/flat/1"
    source_number = payload.shard_of(url, 4)
    target_number = (source_number + 1) % 4
    source_path = root / "d" / f"{source_number:02d}.json"
    target_path = root / "d" / f"{target_number:02d}.json"
    source = json.loads(source_path.read_text(encoding="utf-8"))
    target = json.loads(target_path.read_text(encoding="utf-8"))
    target[url] = source.pop(url)
    source_path.write_text(json.dumps(source), encoding="utf-8")
    target_path.write_text(json.dumps(target), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError, match="wrong shard"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_requires_pipeline_outputs(tmp_path):
    root = _dataset(tmp_path)
    (root / "history.json.gz").unlink()

    with pytest.raises(validate_data.DataValidationError,
                       match="missing generated file.*history.json.gz"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_rejects_inconsistent_photo_metrics(tmp_path):
    root = _dataset(tmp_path)
    meta_path = root / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["photos"]["critical_deferred"] = 2
    meta_path.write_text(json.dumps(meta), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError,
                       match="critical_deferred exceeds critical"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_rejects_inconsistent_photo_scopes(tmp_path):
    root = _dataset(tmp_path)
    meta_path = root / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["photos"]["gallery_cache_hits"] = 1
    meta_path.write_text(json.dumps(meta), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError,
                       match="cache scopes do not add up"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_rejects_photo_mode_with_heuristic_fallback(
        tmp_path):
    root = _dataset(tmp_path)
    meta_path = root / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["photos"]["heuristic_fallback_enabled"] = True
    meta_path.write_text(json.dumps(meta), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError,
                       match="heuristic fallback must be disabled"):
        validate_data.validate_data_dir(root)

def test_generated_dataset_validator_rejects_impossible_unresolved_group_counts(
        tmp_path):
    root = _dataset(tmp_path)
    meta_path = root / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["photos"]["critical_with_photos"] = 0
    meta["photos"]["critical_without_photos"] = 1
    meta["photos"]["unresolved_size_groups"] = 1
    meta["photos"]["unresolved_size_listings"] = 1
    meta_path.write_text(json.dumps(meta), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError,
                       match="unresolved size-group counts are inconsistent"):
        validate_data.validate_data_dir(root)

def test_source_continuity_allows_a_first_publication(tmp_path):
    summary = validate_data.validate_data_dir(_dataset(tmp_path))

    assert summary["continuity"] == {
        "has_previous": False,
        "checked": 0,
        "override": False,
        "regressions": [],
        "declines": [],
    }

def test_source_continuity_allows_a_persistently_blocked_source(tmp_path):
    root = _dataset(tmp_path)
    previous = _meta(root)
    blocked = {"status": "blocked", "current": 0, "served_unique": 0}
    previous["coverage"]["by_source"]["olx"] = blocked
    current_path = root / "meta.json"
    current = _meta(root)
    current["coverage"]["by_source"]["olx"] = blocked
    current_path.write_text(json.dumps(current), encoding="utf-8")

    summary = validate_data.validate_data_dir(root, previous_meta=previous)

    assert summary["continuity"]["checked"] == 2
    assert summary["continuity"]["regressions"] == []

def test_source_continuity_rejects_a_contributing_source_outage(tmp_path):
    root = _dataset(tmp_path)
    previous = _meta(root)
    previous_otodom = previous["coverage"]["by_source"]["otodom"]
    previous_otodom.update(status="partial", current=15_949,
                            served_unique=15_949)
    current_path = root / "meta.json"
    current = _meta(root)
    current_otodom = current["coverage"]["by_source"]["otodom"]
    current_otodom.update(status="blocked", current=0, served_unique=0)
    current_path.write_text(json.dumps(current), encoding="utf-8")

    with pytest.raises(
            validate_data.DataValidationError,
            match=r"source continuity regression: otodom partial/15,949 -> blocked/0"):
        validate_data.validate_data_dir(root, previous_meta=previous)

def test_source_continuity_treats_a_removed_source_as_unknown_zero(tmp_path):
    root = _dataset(tmp_path)
    previous = _meta(root)
    current_path = root / "meta.json"
    current = _meta(root)
    del current["coverage"]["by_source"]["otodom"]
    current_path.write_text(json.dumps(current), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError,
                       match=r"otodom partial/1 -> unknown/0"):
        validate_data.validate_data_dir(root, previous_meta=previous)

@pytest.mark.parametrize(("status", "current_count"), [
    ("unknown", 1),
    ("healthy", 0),
])
def test_source_continuity_rejects_each_unavailable_condition(
        tmp_path, status, current_count):
    root = _dataset(tmp_path)
    previous = _meta(root)
    current = _meta(root)
    current["coverage"]["by_source"]["otodom"].update(
        status=status,
        current=current_count,
        served_unique=current_count,
    )
    (root / "meta.json").write_text(json.dumps(current), encoding="utf-8")

    with pytest.raises(validate_data.DataValidationError,
                       match="source continuity regression: otodom"):
        validate_data.validate_data_dir(root, previous_meta=previous)

def test_source_continuity_allows_positive_drift_and_blocked_recovery(tmp_path):
    root = _dataset(tmp_path)
    previous = _meta(root)
    previous_otodom = previous["coverage"]["by_source"]["otodom"]
    previous_otodom.update(status="blocked", current=0, served_unique=0)
    previous_gratka = previous["coverage"]["by_source"]["gratka"]
    previous_gratka.update(current=2, served_unique=2)

    summary = validate_data.validate_data_dir(root, previous_meta=previous)

    assert summary["continuity"]["checked"] == 1
    assert summary["continuity"]["regressions"] == []

@pytest.mark.parametrize("status", ["healthy", "partial"])
def test_source_continuity_rejects_false_healthy_incident_counts(status):
    previous = {"coverage": {"by_source": {
        "gratka": {"status": "healthy", "current": 12368},
        "morizon": {"status": "healthy", "current": 12367},
    }}}
    current = {name: {"status": status, "current": 37, "portal_total": 37,
                      "served_unique": 37, "pct": 100.0}
               for name in ("gratka", "morizon")}
    with pytest.raises(validate_data.DataValidationError, match="50% fewer"):
        validate_data.validate_source_continuity(current, previous)
    report = validate_data.validate_source_continuity(current, previous,
                                                     allow_regression=True)
    assert {r["source"] for r in report["regressions"]} == {"gratka", "morizon"}
    assert all(r["reason"] == "volume" for r in report["regressions"])

@pytest.mark.parametrize("old,new,allowed", [
    (1000, 980, True), (1000, 500, True), (1000, 499, False),
    (100, 50, True), (100, 49, False), (99, 1, True), (0, 200, True),
])
def test_source_continuity_volume_boundaries(old, new, allowed):
    previous = {"coverage": {"by_source": {"otodom": {"status": "partial", "current": old}}}}
    current = {"otodom": {"status": "partial", "current": new}}
    if allowed:
        assert not validate_data.validate_source_continuity(current, previous)["regressions"]
    else:
        with pytest.raises(validate_data.DataValidationError, match="50% fewer"):
            validate_data.validate_source_continuity(current, previous)

@pytest.mark.parametrize("old,new,warned", [
    (1000, 800, False), (1000, 799, True), (1000, 500, True),
    (100, 79, True), (99, 60, False),
])
def test_source_continuity_warns_below_eighty_percent(old, new, warned):
    previous = {"coverage": {"by_source": {"morizon": {"status": "partial", "current": old}}}}
    current = {"morizon": {"status": "partial", "current": new}}

    report = validate_data.validate_source_continuity(current, previous)

    assert report["regressions"] == []
    expected = [{"source": "morizon", "previous_current": old,
                 "current_current": new}] if warned else []
    assert report["declines"] == expected

def test_source_continuity_reports_a_type_decline_inside_a_stable_source():
    previous = {"coverage": {"by_source": {"olx": {
        "status": "partial", "current": 2000,
        "types": {"house": {"status": "partial", "current": 271}},
    }}}}
    current = {"olx": {"status": "partial", "current": 1950,
                       "types": {"house": {"status": "partial", "current": 180}}}}

    report = validate_data.validate_source_continuity(current, previous)

    assert [d["source"] for d in report["declines"]] == ["olx/house"]

def test_source_decline_is_a_cli_warning_and_summary_line(tmp_path, monkeypatch, capsys):
    root = _dataset(tmp_path / "current")
    previous = _meta(root)
    previous["coverage"]["by_source"]["gratka"]["current"] = 13_000
    current = _meta(root)
    current["coverage"]["by_source"]["gratka"]["current"] = 8_271
    (root / "meta.json").write_text(json.dumps(current), encoding="utf-8")
    previous_path = tmp_path / "previous.json"
    previous_path.write_text(json.dumps(previous), encoding="utf-8")
    summary_path = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary_path))

    assert validate_data.main([str(root), "--previous-meta", str(previous_path)]) == 0

    assert "::warning::Source decline: gratka 13,000 -> 8,271 (64% kept)" in (
        capsys.readouterr().err)
    assert "**Source decline warning:** gratka 13,000 -> 8,271" in (
        summary_path.read_text())

def test_source_continuity_type_collapse_cannot_hide_behind_stable_total():
    previous = {"coverage": {"by_source": {"gratka": {
        "status": "healthy", "current": 12000,
        "types": {"flat": {"status": "healthy", "current": 9000},
                  "house": {"status": "healthy", "current": 3000}},
    }}}}
    current = {"gratka": {"status": "healthy", "current": 12000,
        "types": {"flat": {"status": "healthy", "current": 11996},
                  "house": {"status": "healthy", "current": 4}}}}
    with pytest.raises(validate_data.DataValidationError, match="gratka/house.*3,000 -> healthy/4"):
        validate_data.validate_source_continuity(current, previous)

def test_volume_override_is_logged_in_cli_and_summary(tmp_path, monkeypatch, capsys):
    root = _dataset(tmp_path / "current")
    previous = _meta(root)
    previous["coverage"]["by_source"]["gratka"]["current"] = 12368
    previous_path = tmp_path / "previous.json"
    previous_path.write_text(json.dumps(previous))
    summary_path = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary_path))
    args = [str(root), "--previous-meta", str(previous_path)]
    assert validate_data.main(args) == 1
    assert not summary_path.exists()
    assert validate_data.main(args + ["--allow-source-regression"]) == 0
    assert "50% fewer" in capsys.readouterr().err
    assert "operator override accepted" in summary_path.read_text()
    assert "50% fewer" in summary_path.read_text()

def test_source_continuity_override_is_explicit_and_reported(tmp_path, capsys):
    root = _dataset(tmp_path / "current")
    previous = _meta(root)
    previous["coverage"]["by_source"]["otodom"].update(
        current=15_949, served_unique=15_949)
    current = _meta(root)
    current["coverage"]["by_source"]["otodom"].update(
        status="blocked", current=0, served_unique=0)
    (root / "meta.json").write_text(json.dumps(current), encoding="utf-8")
    previous_path = tmp_path / "previous-meta.json"
    previous_path.write_text(json.dumps(previous), encoding="utf-8")

    result = validate_data.main([
        str(root), "--previous-meta", str(previous_path),
        "--allow-source-regression",
    ])

    assert result == 0
    assert "override enabled" in capsys.readouterr().err

def test_source_continuity_rejects_malformed_previous_metadata(tmp_path):
    root = _dataset(tmp_path)

    with pytest.raises(validate_data.DataValidationError,
                       match="previous meta.coverage must be an object"):
        validate_data.validate_data_dir(root, previous_meta={})

def _rcn_meta():
    return {
        "updated": "2026-09-26T12:00:00+00:00",
        "rcn_health": {"status": "healthy", "fetched": "2026-09-26",
                       "counts": {"lokale": 100, "budynki": 200}, "error": None},
        "rcn": {"matched": 15}, "rcn_stats": {"towns": 1, "gap_pairs": 5},
        "sold_confirmed": 5,
    }

@pytest.mark.parametrize("group,key", [
    ("rcn", "matched"), ("rcn_stats", "towns"),
    ("rcn_stats", "gap_pairs"), (None, "sold_confirmed"),
])
def test_rcn_evidence_cannot_disappear(group, key):
    import copy
    previous = _rcn_meta()
    current = copy.deepcopy(previous)
    (current[group] if group else current)[key] = 0
    with pytest.raises(validate_data.DataValidationError, match="RCN"):
        validate_data.validate_rcn(current, {"towns": {"gliwice": {}}}, previous)

def test_rcn_guard_catches_incident_with_legacy_metadata_and_ignores_source_override(tmp_path):
    root = _dataset(tmp_path)
    previous = _meta(root)
    previous.update(rcn={"matched": 2849}, rcn_stats={"towns": 63, "gap_pairs": 13},
                    sold_confirmed=15)
    current = _meta(root)
    current.update(rcn={"matched": 0}, rcn_stats={"towns": 0, "gap_pairs": 0},
                   sold_confirmed=0)
    (root / "meta.json").write_text(json.dumps(current))
    with pytest.raises(validate_data.DataValidationError, match="RCN continuity"):
        validate_data.validate_data_dir(root, previous_meta=previous,
                                        allow_source_regression=True)

@pytest.mark.parametrize("change,reason", [
    ({"status": "unavailable"}, "unavailable"),
    ({"counts": {"lokale": 0, "budynki": 20}}, "populated"),
    ({"fetched": "2026-09-17"}, "stale"),
    ({"fetched": "2026-09-27"}, "future"),
    ({"fetched": "broken"}, "invalid"),
    ({"status": "degraded", "error": None}, "reason"),
])
def test_rcn_health_must_reflect_usable_evidence(change, reason):
    meta = _rcn_meta()
    meta["rcn_health"].update(change)
    with pytest.raises(validate_data.DataValidationError, match=reason):
        validate_data.validate_rcn(meta, {"towns": {"gliwice": {}}})

def test_degraded_rcn_is_reported_without_losing_previous_evidence(tmp_path):
    root = _dataset(tmp_path)
    current = _meta(root)
    current.update(_rcn_meta())
    current["rcn_health"].update(status="degraded", fetched="2026-09-17", error="bad page")
    (root / "meta.json").write_text(json.dumps(current))
    (root / "rcnstats.json").write_text(json.dumps({"towns": {"gliwice": {}}}))
    summary = validate_data.validate_data_dir(root)
    assert "**RCN:** degraded; snapshot 2026-09-17" in validate_data.github_summary(summary)

def test_rcn_count_collapse_and_empty_benchmarks_fail():
    previous = _rcn_meta()
    current = _rcn_meta()
    current["rcn_health"]["counts"]["budynki"] = 159
    with pytest.raises(validate_data.DataValidationError, match="more than 20%"):
        validate_data.validate_rcn(current, {"towns": {"gliwice": {}}}, previous)
    with pytest.raises(validate_data.DataValidationError, match="benchmarks"):
        validate_data.validate_rcn(previous, {"towns": {}})
    current.pop("rcn_health")
    with pytest.raises(validate_data.DataValidationError, match="disappeared"):
        validate_data.validate_rcn(current, {}, previous)

@pytest.mark.parametrize('reason,text', [
    ('rate_limited', 'paused after HTTP 429; cursor retained for next run'),
    ('errors', 'paused after request errors; failed cursors retained'),
    ('budget', 'maintenance budget reached; resumes next run'),
    ('complete', 'cycle complete'),
])
def test_run_summary_explains_archive_progress_separately_from_current_health(
        tmp_path, reason, text):
    root = _dataset(tmp_path)
    meta = _meta(root)
    meta['coverage']['by_source']['nieruchomosci-online'] = {
        'status':'healthy', 'current':12, 'served_unique':12,
        'archive_harvest':{
            'mode':'partial' if reason != 'complete' else 'refresh',
            'refreshed':'2026-09-24', 'stop_reason':reason,
            'pending':53 if reason != 'complete' else 0, 'cycle_records':25326,
            'seconds':529.5, 'budget_seconds':900, 'failed_requests':1,
        },
    }
    (root/'meta.json').write_text(json.dumps(meta))
    summary = validate_data.validate_data_dir(root)
    markdown = validate_data.github_summary(summary)
    assert '| nieruchomosci-online | healthy |' in markdown
    assert '**Archive maintenance (nieruchomosci-online):**' in markdown
    assert text in markdown and '25,326 cycle records' in markdown
    assert '529.5s / 900.0s budget' in markdown
    assert 'recorded refresh 2026-09-24' in markdown
    assert '1 failed request(s)' in markdown

def test_run_summary_accepts_legacy_archive_metadata(tmp_path):
    summary = validate_data.validate_data_dir(_dataset(tmp_path))
    summary['sources']['gratka']['archive_harvest'] = {
        'mode':'cached', 'refreshed':'2026-09-24', 'records':99, 'complete':False}
    markdown = validate_data.github_summary(summary)
    assert 'cached; recorded refresh 2026-09-24' in markdown
    assert 'HTTP 429' not in markdown and 'cycle complete' not in markdown

def _with_towns(root, named, current=1000):
    meta = _meta(root)
    meta["towns"] = {"otodom": {"current": current, "with_town": named}}
    (root / "meta.json").write_text(json.dumps(meta))
    return meta

def test_source_that_stops_naming_towns_blocks_publication(tmp_path):
    root = _dataset(tmp_path)
    previous = _with_towns(root, 990)
    _with_towns(root, 0)
    with pytest.raises(validate_data.DataValidationError, match="otodom ads with a town fell"):
        validate_data.validate_data_dir(root, previous_meta=previous)
    result = validate_data.validate_data_dir(root, previous_meta=previous,
                                             allow_source_regression=True)
    assert result["low_town_share"] == {"otodom": 0}

@pytest.mark.parametrize("previous_named", [None, 0, 500])
def test_source_already_without_towns_only_warns(tmp_path, capsys, previous_named):
    root = _dataset(tmp_path / "data")
    previous = _meta(root) if previous_named is None else _with_towns(root, previous_named)
    previous_path = tmp_path / "previous.json"
    previous_path.write_text(json.dumps(previous))
    _with_towns(root, 0)
    assert validate_data.main([str(root), "--previous-meta", str(previous_path)]) == 0
    assert "::warning::Ads that name a town: otodom 0%" in capsys.readouterr().err

def test_large_history_file_warns_before_the_github_limit(tmp_path, capsys, monkeypatch):
    root = _dataset(tmp_path)
    assert validate_data.main([str(root)]) == 0
    assert "history.json.gz is" not in capsys.readouterr().err
    monkeypatch.setattr(validate_data, "HISTORY_SIZE_WARNING_BYTES", 1)
    assert validate_data.main([str(root)]) == 0
    assert "GitHub rejects files above 100 MB" in capsys.readouterr().err
