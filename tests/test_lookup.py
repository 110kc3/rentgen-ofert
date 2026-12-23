"""Portal-link lookup: ad identity keys, index build, extension copy and browser client."""
import json
import os
import pathlib
import subprocess

import pytest

from scraper import payload
from scripts import build_lookup, package_extension

ROOT = pathlib.Path(__file__).resolve().parents[1]
VECTORS = json.loads((ROOT / "tests/fixtures/lookup_keys.json").read_text(encoding="utf-8"))
OTODOM = "https://www.otodom.pl/pl/oferta/mieszkanie-ID4Ehz0"
GRATKA = "https://gratka.pl/nieruchomosci/mieszkanie-opole/ob/49832723"
OLD_OLX = "https://www.olx.pl/d/oferta/stare-ogloszenie-CID3-ID1oldAd.html"
GONE = "https://opole.nieruchomosci-online.pl/dom,stary/26939691.html"


@pytest.mark.parametrize("url,expected", VECTORS["cases"])
def test_portal_key_vectors(url, expected):
    assert build_lookup.portal_key(url) == expected


def _site(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    (site / "regions.json").write_text(json.dumps({"regions": [
        {"slug": "opolskie", "label": "woj. opolskie"},
        {"slug": "slaskie", "label": "woj. śląskie"}]}), encoding="utf-8")
    current = [{
        "url": OTODOM, "title": "Mieszkanie", "type": "flat", "locality": "Opole", "area": 37.0,
        "rooms": 2, "first_seen": "2026-10-01", "price": 380000, "relisted": True,
        "sources": ["otodom", "gratka"],
        "price_history": [{"date": "2026-10-01", "price": 400000}, {"date": "2026-11-01", "price": 380000}],
        "offers": [{"source": "otodom", "url": OTODOM}, {"source": "gratka", "url": GRATKA}],
        "timeline": [
            {"date": "2026-10-01", "kind": "listed", "price": 400000, "url": OLD_OLX},
            {"date": "2026-10-20", "kind": "relist", "price": 395000, "url": OTODOM},
            {"date": "2026-11-01", "kind": "price", "price": 380000, "url": OTODOM}],
    }]
    archive = [{
        "url": GONE, "title": "Dom", "type": "house", "locality": "Opole", "first_seen": "2026-01-01",
        "price": 900000, "delisted": "2026-06-01", "sold": {"date": "2026-07-01"}, "source": "nieruchomosci-online",
        "timeline": [{"date": "2026-01-01", "kind": "listed", "price": 950000, "url": GONE},
                     {"date": "2026-03-01", "kind": "price", "price": 900000, "url": GONE},
                     {"date": "2026-06-01", "kind": "delisted"}],
    }, {
        "url": OTODOM, "title": "Mieszkanie", "type": "flat", "locality": "Opole", "price": 420000,
        "delisted": "2026-08-01", "timeline": [{"date": "2026-05-01", "kind": "listed", "price": 420000, "url": OTODOM}],
    }]
    data = site / "data" / "opolskie"
    payload.build(current, data, archive=archive, shards=4, log=lambda *a: None)
    (data / "meta.json").write_text(json.dumps({"updated": "2026-12-13T03:17:30+00:00"}), encoding="utf-8")
    return site


def _entries(site, key):
    manifest = json.loads((site / "lookup/manifest.json").read_text(encoding="utf-8"))
    shard = payload.shard_of(key, manifest["shards"])
    return json.loads((site / f"lookup/{shard:03d}.json").read_text(encoding="utf-8")).get(key, [])


def test_build_maps_every_observed_portal_url_to_its_card(tmp_path):
    site = _site(tmp_path)
    manifest = build_lookup.build(site)
    assert manifest["regions"] == [{"slug": "opolskie", "label": "woj. opolskie",
                                    "updated": "2026-12-13T03:17:30+00:00", "cards": 3}]
    assert manifest["keys"] == 4
    for key in ("gratka:49832723", "olx:1oldAd"):
        [entry] = _entries(site, key)
        assert entry["c"] == OTODOM and entry["r"] == "opolskie"
    current, archived = _entries(site, "otodom:4Ehz0")
    assert current["c"] == OTODOM and "a" in archived and archived["s"]["dl"] == "2026-08-01"
    summary = current["s"]
    assert (summary["p0"], summary["p"], summary["pmax"], summary["pc"], summary["rl"]) == (400000, 380000, 400000, 1, 1)
    assert summary["p0d"] == "2026-10-01"
    assert summary["src"] == ["otodom", "gratka"] and summary["fs"] == "2026-10-01"
    [gone] = _entries(site, "nol:26939691")
    assert gone["s"]["sd"] is True and gone["s"]["p0"] == 950000 and gone["s"]["p"] == 900000


def test_rebuild_replaces_the_previous_index_without_leftovers(tmp_path):
    site = _site(tmp_path)
    build_lookup.build(site)
    (site / "lookup/999.json").write_text("{}", encoding="utf-8")
    build_lookup.build(site)
    assert not (site / "lookup/999.json").exists()
    assert sorted(p.name for p in site.iterdir()) == ["data", "lookup", "regions.json"]


def test_disabled_region_is_not_indexed_even_with_leftover_data(tmp_path):
    site = _site(tmp_path)
    catalog = json.loads((site / "regions.json").read_text(encoding="utf-8"))
    catalog["regions"][0]["enabled"] = False
    (site / "regions.json").write_text(json.dumps(catalog), encoding="utf-8")
    manifest = build_lookup.build(site)
    assert manifest["regions"] == [] and manifest["keys"] == 0


def test_region_without_publication_is_skipped(tmp_path):
    site = _site(tmp_path)
    (site / "data" / "slaskie").mkdir()
    manifest = build_lookup.build(site)
    assert [r["slug"] for r in manifest["regions"]] == ["opolskie"]


def test_extension_ships_the_site_lookup_client_and_packages(tmp_path):
    _, found = package_extension.problems()
    assert found == []
    archive = package_extension.package(tmp_path)
    assert archive.name.startswith("rentgen-ofert-extension-")


def test_firefox_manifest_requirements_are_enforced():
    manifest, _ = package_extension.problems()
    assert package_extension.firefox_problems(manifest) == []
    broken = {**manifest, "background": {"service_worker": "background.js"}, "browser_specific_settings": {}}
    assert len(package_extension.firefox_problems(broken)) == 3


def test_browser_client_agrees_with_builder(tmp_path):
    site = _site(tmp_path)
    build_lookup.build(site)
    env = {**os.environ, "LOOKUP_SITE": str(site)}
    result = subprocess.run(["node", "--test", str(ROOT / "tests/lookup.cjs")],
                            capture_output=True, text=True, env=env)
    assert result.returncode == 0, result.stdout + result.stderr


def test_negotiation_contract():
    result = subprocess.run(["node", "--test", str(ROOT / "tests/negotiation.cjs")],
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


def _event(date, kind, price, url):
    return {"date": date, "kind": kind, "price": price, "url": url}


def _change(face, timeline, cheapest=None):
    summary = build_lookup.summarize(face, {"timeline": timeline, "cheapest": cheapest})
    return summary.get("p0"), summary["p"], summary.get("pc"), summary.get("p0d")


def test_two_offers_at_different_prices_are_not_a_price_change():
    timeline = [_event("2026-12-01", "listed", 370605, OTODOM), _event("2026-12-01", "listed", 346434, GRATKA)]
    assert _change({"url": OTODOM, "price": 346434}, timeline, {"url": GRATKA, "price": 346434}) \
        == (346434, 346434, None, "2026-12-01")
    later = [_event("2026-11-01", "listed", 300000, OTODOM), _event("2026-12-01", "listed", 320000, GRATKA)]
    assert _change({"url": GRATKA, "price": 320000}, later) == (320000, 320000, None, "2026-12-01")


def test_price_changes_of_another_offer_are_not_counted():
    timeline = [_event("2026-10-01", "listed", 400000, OTODOM), _event("2026-10-01", "listed", 390000, GRATKA),
                _event("2026-11-01", "price", 395000, OTODOM), _event("2026-11-02", "price", 380000, GRATKA)]
    assert _change({"url": GRATKA, "price": 380000}, timeline) == (390000, 380000, 1, "2026-10-01")


def test_relisted_offer_keeps_the_price_of_the_ad_it_replaced():
    timeline = [_event("2026-10-01", "listed", 420000, OLD_OLX), _event("2026-10-01", "listed", 400000, GRATKA),
                _event("2026-11-01", "relist", 380000, OTODOM)]
    assert _change({"url": OTODOM, "price": 380000}, timeline) == (400000, 380000, None, "2026-10-01")


def test_first_price_is_omitted_when_the_offer_has_no_recorded_price():
    timeline = [_event("2026-10-01", "listed", 420000, OTODOM)]
    assert _change({"url": GRATKA, "price": 400000}, timeline) == (None, 400000, None, None)
