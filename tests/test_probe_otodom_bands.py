"""Otodom band probe: walks, repeat accounting and stopping at the first refusal."""
from scripts import probe_otodom_bands as probe


def _item(ad_id, promoted=False):
    return {"id": ad_id, "slug": f"ad-{ad_id}", "isPromoted": promoted, "estate": "FLAT",
            "transaction": "SELL", "totalPrice": {"value": 300000}, "areaInSquareMeters": 50,
            "location": {"address": {"city": {"name": "Gliwice"}, "province": {"code": "slaskie"}}}}


def _fake(pages_by_query, refuse_on=None):
    calls = []

    def fetch(extra, page):
        calls.append((extra, page))
        if refuse_on and refuse_on(extra, page):
            raise probe.Refused(f"HTTP 403 for page {page} {extra!r}")
        pages = pages_by_query.get(extra, [[_item(1)]])
        return pages[page - 1], 7, len(pages)
    return fetch, calls


def test_walk_counts_repeats_and_promoted_repeats():
    fetch, _ = _fake({"q": [[_item(1, True), _item(2)], [_item(1, True), _item(3)], [_item(2), _item(4)]]})
    row = probe.walk(fetch, "q", 10)
    assert (row["served"], row["unique"], row["repeated_ids"], row["repeated_promoted"]) == (6, 4, 2, 1)
    assert [p["new"] for p in row["pages"]] == [2, 1, 1]
    assert row["max_appearances"] == 2


def test_walk_respects_page_limit():
    fetch, calls = _fake({"q": [[_item(i)] for i in range(10)]})
    assert probe.walk(fetch, "q", 3)["walked_pages"] == 3
    assert len(calls) == 3


def test_run_stops_at_first_refusal_and_keeps_what_it_measured():
    band = probe.band_query(*probe.WALK_BAND)
    fetch, calls = _fake({band: [[_item(1)], [_item(2)]]}, refuse_on=lambda extra, page: extra == band and page == 2)
    report = probe.run(fetch)
    assert "totals" in report and "band_walk" not in report
    assert report["refused"].startswith("HTTP 403")
    assert calls[-1] == (band, 2)
    assert any("Stopped" in line for line in probe.summary_lines(report))


def test_band_totals_cover_every_seed_band_once():
    fetch, calls = _fake({})
    totals = probe.band_totals(fetch)
    assert len(totals["bands"]) == len(probe.bands.SEED_EDGES) + 1
    assert totals["bands"][-1]["hi"] is None and calls[-1][0].startswith("priceMin=")
