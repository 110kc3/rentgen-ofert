"""History lifecycle: url-fallback matching, archived ingestion, delist sweep,
timeline and archive building. Offline — no network."""
import datetime as dt
import json
import threading
import time
import pytest

from scraper import delist, history, net

H1, H2 = 3, 5
FAR = (1 << 64) - 1

def _prop(**kw):
    base = dict(type="flat", area=50.0, url="https://otodom.pl/a1", price=300000,
                source="otodom", phashes=[H1], photo_urls=["img1.jpg"],
                title="Mieszkanie", locality="Gliwice", street="Asnyka",
                rooms=2, floor=1, offers=[])
    base.update(kw)
    return base

@pytest.mark.parametrize("price", [350000, 450000])
def test_second_daily_scrape_replaces_price_and_is_idempotent(price):
    records = []
    history.update([_prop(price=400000)], records, "2026-09-04")
    history.update([_prop(price=400000)], records, "2026-09-05")
    for _ in range(2):
        current = _prop(price=price)
        history.update([current], records, "2026-09-05")
    assert len(records[0]["observations"]) == 2
    assert current["price_history"][-1] == {"date": "2026-09-05", "price": price}
    assert current["timeline"][-1]["kind"] == "price"
    assert current["timeline"][-1]["price"] == current["price"]

def test_daily_replacement_keeps_other_portal_and_archive_observations():
    records = []
    offers = [{"url": "a", "source": "otodom", "price": 400000},
              {"url": "b", "source": "olx", "price": 390000}]
    history.update([_prop(url="a", offers=offers)], records, "2026-09-05")
    rec = records[0]
    history._observe(rec, offers[0], "2026-09-05", status="archived")
    offers[0]["price"] = 350000
    current = _prop(url="a", offers=offers, price=350000)
    history.update([current], records, "2026-09-05")
    assert len(rec["observations"]) == 3
    assert current["price_history"][-1]["price"] == 350000
    assert next(o for o in rec["observations"] if o["url"] == "b")["price"] == 390000
    assert next(o for o in rec["observations"] if o.get("status"))["price"] == 400000

@pytest.mark.parametrize("conflict", [
    {"locality": "Częstochowa"}, {"street": "Lipowa"}, {"rooms": 4}, {"floor": 8},
])
def test_reused_photo_does_not_transfer_conflicting_history_or_archive(conflict):
    records = []
    history.update([_prop()], records, "2026-06-01")
    other = _prop(url="https://olx.pl/other", **conflict)
    assert history.observe_archived([other], records, "2026-06-10") == 0
    assert "delisted" not in records[0]
    history.update([other], records, "2026-06-11")
    assert len(records) == 2
    assert other["first_seen"] == "2026-06-11"
    assert not other["relisted"]
    assert records[0]["last_seen"] == "2026-06-01"

def test_developer_photo_record_is_not_a_resale_identity():
    records = []
    history.update([_prop(development=True)], records, "2026-06-01")
    other = _prop(url="https://olx.pl/resale")
    history.update([other], records, "2026-06-11")
    assert len(records) == 2
    assert not other["relisted"]

def test_reenrich_removes_retracted_sales_from_card_and_timeline():
    from scraper import rcn
    records = []
    history.update([_prop()], records, "2026-06-01")
    records[0]["sales"] = [{"kind": "past", "date": "2025-01-01", "price": 200000}]
    current = _prop()
    history.update([current], records, "2026-06-02")
    assert current["sales"]
    rcn.match(records, {"lokale": [], "budynki": []}, log=lambda *a: None)
    history.reenrich([current])
    assert "sales" not in current
    assert not any(e["kind"].startswith("sale") for e in current["timeline"])
    records[0]["delisted"] = "2026-06-03"
    assert history.build_archive(records)[0]["sold"] is None

def test_photo_match_appends_observation_and_snapshot():
    records = []
    history.update([_prop()], records, "2026-06-01")
    history.update([_prop(url="https://olx.pl/b2", phashes=[H2], price=290000,
                          source="olx")], records, "2026-06-05")
    assert len(records) == 1
    rec = records[0]
    assert [o["url"] for o in rec["observations"]] == ["https://otodom.pl/a1", "https://olx.pl/b2"]
    assert rec["last_seen"] == "2026-06-05"
    assert rec["snapshot"]["street"] == "Asnyka"
    assert rec["photo_urls"] == ["img1.jpg"]

def test_url_fallback_prevents_record_bloat_for_photoless_listings():
    records = []
    p = _prop(phashes=[], photo_urls=[])
    history.update([dict(p)], records, "2026-06-01")
    history.update([dict(p)], records, "2026-06-02")
    assert len(records) == 1

def test_different_photos_same_url_do_not_merge():
    records = []
    history.update([_prop()], records, "2026-06-01")
    history.update([_prop(phashes=[FAR], area=50.0)], records, "2026-06-02")
    assert len(records) == 2

def test_observe_archived_marks_delisted():
    records = []
    history.update([_prop(source="nieruchomosci-online",
                          url="https://x.nieruchomosci-online.pl/1.html")],
                   records, "2026-06-01")
    archived = [_prop(source="nieruchomosci-online",
                      url="https://x.nieruchomosci-online.pl/1.html",
                      archived=True)]
    n = history.observe_archived(archived, records, "2026-06-10")
    assert n == 1
    assert records[0]["delisted"] == "2026-06-10"
    statuses = [o.get("status") for o in records[0]["observations"]]
    assert "archived" in statuses

def test_relist_clears_delisted():
    records = []
    history.update([_prop()], records, "2026-06-01")
    records[0]["delisted"] = "2026-06-05"
    history.update([_prop(url="https://otodom.pl/new", phashes=[H2])],
                   records, "2026-06-20")
    assert "delisted" not in records[0]
    assert len(records) == 1

def test_timeline_orders_and_labels_events():
    rec = {
        "type": "flat", "area": 50.0, "first_seen": "2026-06-01",
        "delisted": "2026-06-20",
        "observations": [
            {"date": "2026-06-01", "price": 300000, "url": "u1", "source": "otodom"},
            {"date": "2026-06-05", "price": 290000, "url": "u1", "source": "otodom"},
            {"date": "2026-06-08", "price": 290000, "url": "u2", "source": "olx"},
        ],
        "sales": [
            {"date": "2021-03-01", "price": 200000, "kind": "past", "confidence": "wysoka"},
            {"date": "2026-08-01", "price": 285000, "kind": "sold", "confidence": "wysoka"},
        ],
    }
    kinds = [e["kind"] for e in history.timeline(rec)]
    assert kinds == ["sale_past", "listed", "price", "relist", "delisted", "sale"]

def test_build_archive_only_delisted():
    records = [
        {"type": "flat", "area": 50.0, "first_seen": "2026-06-01",
         "observations": [{"date": "2026-06-01", "price": 300000, "url": "u1", "source": "otodom"}],
         "snapshot": {"title": "M3", "locality": "Gliwice"}},
        {"type": "flat", "area": 60.0, "first_seen": "2026-06-01", "delisted": "2026-06-15",
         "observations": [{"date": "2026-06-01", "price": 400000, "url": "u2", "source": "olx"}],
         "snapshot": {"title": "M4", "locality": "Zabrze"},
         "sales": [{"date": "2026-07-01", "price": 395000, "kind": "sold", "confidence": "średnia"}]},
    ]
    arch = history.build_archive(records)
    assert len(arch) == 1
    assert arch[0]["title"] == "M4"
    assert arch[0]["sold"]["price"] == 395000
    assert arch[0]["price"] == 400000

class _FakeResp:
    def __init__(self, status=200, text="", url="", history=()):
        self.status_code, self.text, self.url, self.history = status, text, url, list(history)

class _FakeSession:
    def __init__(self, resp):
        self.resp = resp

    def get(self, url, **kw):
        return self.resp

def test_delist_sweep_confirms_404():
    records = []
    history.update([_prop()], records, "2026-06-01")
    n = delist.sweep(records, "2026-06-20", _FakeSession(_FakeResp(status=404)),
                     active_urls=set(), log=lambda *a: None)
    assert n == 1
    assert records[0]["delisted"] == "2026-06-01"

def test_delist_sweep_respects_grace_and_live_pages():
    records = []
    history.update([_prop()], records, "2026-06-01")
    live = _FakeSession(_FakeResp(status=200, text="<h1>Mieszkanie na sprzedaż</h1>"))
    assert delist.sweep(records, "2026-06-03", live, log=lambda *a: None) == 0
    assert delist.sweep(records, "2026-06-20", live, log=lambda *a: None) == 0
    assert "delisted" not in records[0]

def test_the_delist_sweep_asks_concurrently():
    """300 sequential liveness GETs cost 27-44 min of three separate runs
    (31422141701, 31468177600, 31502042693) — response-time-driven, for the
    same 300 questions every time."""
    records = []
    for i in range(24):
        history.update([_prop(url=f"https://otodom.pl/{i}", area=50.0 + 5 * i,
                              phashes=[])], records, "2026-06-01")
    assert len(records) == 24
    live = set()
    peak = [0]
    lock = threading.Lock()

    def slow_probe(url, session, **kw):
        with lock:
            live.add(url)
            peak[0] = max(peak[0], len(live))
        time.sleep(0.02)
        with lock:
            live.discard(url)
        return False

    delist.sweep(records, "2026-06-20", None, log=lambda *a: None,
                 probe=slow_probe, max_workers=8)
    assert peak[0] > 1, "the sweep asked one URL at a time"

def test_the_delist_sweep_stops_at_its_budget():
    """Unasked is not concluded: they keep their place at the front of the
    oldest-first queue and come round again next run."""
    records = []
    for i in range(10):
        history.update([_prop(url=f"https://otodom.pl/{i}", area=50.0 + 5 * i,
                              phashes=[])], records, "2026-06-01")
    assert len(records) == 10
    asked = []
    said = []

    def probe(url, session, **kw):
        asked.append(url)
        return True

    n = delist.sweep(records, "2026-06-20", None, log=said.append,
                     probe=probe, budget_s=-1)
    assert asked == [] and n == 0
    assert not any(r.get("delisted") for r in records)
    assert "budget exhausted" in said[0]
    assert delist.sweep(records, "2026-06-20", None, log=lambda *a: None,
                        probe=probe) == 10

def test_a_liveness_probe_does_not_wait_like_a_scraper():
    """A yes/no question inherits no retry ladder and no 20 s patience."""
    seen = {}

    class _Recording:
        def get(self, url, **kw):
            seen.update(kw)
            return _FakeResp(status=404)

    assert delist.is_gone("https://otodom.pl/x", _Recording()) is True
    assert seen["timeout"] == delist.TIMEOUT < 20
    probe = net.probe_session()
    assert probe.get_adapter("https://otodom.pl").max_retries.total == 0

def test_delist_gone_markers():
    sess = _FakeSession(_FakeResp(status=200, text="To ogłoszenie jest nieaktualne"))
    assert delist.is_gone("https://otodom.pl/x", sess) is True
    sess2 = _FakeSession(_FakeResp(status=200, text='"availability":"https://schema.org/OutOfStock"'))
    assert delist.is_gone("https://x.nieruchomosci-online.pl/1.html", sess2) is True

def test_compact_merges_photoless_duplicates():
    records = [
        {"type": "flat", "area": 50.0, "hashes": [H1], "first_seen": "2026-06-01",
         "observations": [{"date": "2026-06-01", "price": 300000, "url": "u1", "source": "otodom"}],
         "snapshot": {"locality": "Gliwice"}},
        {"type": "flat", "area": 50.0, "hashes": [], "first_seen": "2026-06-02",
         "observations": [{"date": "2026-06-02", "price": 295000, "url": "u1", "source": "otodom"}]},
        {"type": "flat", "area": 50.0, "hashes": [], "first_seen": "2026-06-03",
         "observations": [{"date": "2026-06-03", "price": 295000, "url": "u1", "source": "otodom"}]},
    ]
    out = history.compact(records)
    assert len(out) == 1
    keep = out[0]
    assert keep["hashes"] == [H1]
    assert [o["date"] for o in keep["observations"]] == ["2026-06-01", "2026-06-02", "2026-06-03"]
    assert keep["first_seen"] == "2026-06-01"
    assert keep["last_seen"] == "2026-06-03"

def test_compact_keeps_conflicting_photo_records_apart():
    records = [
        {"type": "flat", "area": 50.0, "hashes": [H1], "first_seen": "2026-06-01",
         "observations": [{"date": "2026-06-01", "url": "u1", "price": 1, "source": "olx"}]},
        {"type": "flat", "area": 50.0, "hashes": [FAR], "first_seen": "2026-06-02",
         "observations": [{"date": "2026-06-02", "url": "u1", "price": 2, "source": "olx"}]},
    ]
    assert len(history.compact(records)) == 2

def test_development_records_skip_relist_delist_rcn_archive():
    from scraper import rcn
    records = []
    dev = _prop(development=True, title="Apartamenty Nowe — etap I")
    history.update([dict(dev)], records, "2026-06-01")
    rec = records[0]
    assert rec["development"] is True
    p2 = dict(dev, url="https://otodom.pl/other-unit")
    history.update([p2], records, "2026-06-10")
    assert p2["relisted"] is False
    n = delist.sweep(records, "2026-06-30", _FakeSession(_FakeResp(status=404)),
                     active_urls=set(), log=lambda *a: None)
    assert n == 0
    snap = {"lokale": [{"d": "2021-01-01", "c": 300000, "a": 50.0, "izb": 2,
                        "kond": 2, "rynek": "w", "msc": "Gliwice",
                        "ul": "Asnyka", "nr": "1"}], "budynki": []}
    assert rcn.match(records, snap, log=lambda *a: None) == 0
    rec["delisted"] = "2026-06-30"
    assert history.build_archive(records) == []

def test_overrides_pin_and_apply(tmp_path):
    from scraper import overrides
    path = tmp_path / "overrides.json"
    overrides.pin("https://otodom.pl/a1", path=path,
                  street="Adama Asnyka", nr="11", floor=3, bogus="dropped")
    records = []
    history.update([_prop()], records, "2026-06-01")
    n = overrides.apply(records, overrides.load(path), log=lambda *a: None)
    assert n == 1
    snap = records[0]["snapshot"]
    assert snap["street"] == "Adama Asnyka" and snap["nr"] == "11" and snap["floor"] == 3
    assert "bogus" not in snap
    assert records[0]["manual"] is True
    assert overrides.apply(records, {"https://x/unknown": {"nr": "5"}},
                           log=lambda *a: None) == 0


@pytest.mark.parametrize("content", ['{"https://otodom.pl/a1": {"nr": "1"},}',
                                     '["https://otodom.pl/a1"]',
                                     '{"https://otodom.pl/a1": "Asnyka 11"}'])
def test_malformed_overrides_fail_loudly_and_are_not_overwritten(tmp_path, content):
    from scraper import overrides
    path = tmp_path / "overrides.json"
    path.write_text(content, encoding="utf-8")
    with pytest.raises(overrides.OverridesError):
        overrides.load(path)
    with pytest.raises(overrides.OverridesError):
        overrides.pin("https://otodom.pl/new", path=path, nr="2")
    assert path.read_text(encoding="utf-8") == content


def test_missing_overrides_file_is_empty(tmp_path):
    from scraper import overrides
    assert overrides.load(tmp_path / "absent.json") == {}


def test_repository_overrides_file_is_valid():
    from scraper import overrides
    assert isinstance(overrides.load(), dict)

def test_repeated_archive_harvests_keep_the_price_history():
    records = []
    ad = dict(url="https://x.nieruchomosci-online.pl/1.html", source="nieruchomosci-online")
    for day in range(1, 8):
        history.update([_prop(price=400000 - day * 1000, **ad)], records, f"2026-06-0{day}")
    for week in range(30):
        date = (dt.date(2026, 6, 10) + dt.timedelta(weeks=week)).isoformat()
        history.observe_archived([_prop(price=393000, **ad)], records, date)
    events = history.build_archive(records)[0]["timeline"]
    assert [e["kind"] for e in events] == ["listed"] + ["price"] * 6 + ["archived", "delisted"]
    assert events[-2]["date"] == "2026-06-10"

def test_second_archiving_after_a_return_is_a_new_event():
    records = []
    history.update([_prop()], records, "2026-06-01")
    history.observe_archived([_prop()], records, "2026-06-02")
    history.update([_prop()], records, "2026-06-03")
    history.observe_archived([_prop()], records, "2026-06-04")
    history.observe_archived([_prop()], records, "2026-06-05")
    dates = [e["date"] for e in history.timeline(records[0]) if e["kind"] == "archived"]
    assert dates == ["2026-06-02", "2026-06-04"]

UNEVEN_OBSERVATIONS = [
    {"date": "2026-06-01", "price": 300000, "url": "a", "source": "otodom"},
    {"date": "2026-06-01", "price": 310000, "url": "b", "source": "olx"},
    {"date": "2026-06-04", "price": 300000, "url": "a", "source": "otodom"},
    {"date": "2026-06-04", "price": 310000, "url": "b", "source": "olx"},
    {"date": "2026-06-05", "price": 310000, "url": "b", "source": "olx"},
    {"date": "2026-06-05", "price": 300000, "url": "a", "source": "otodom"},
    {"date": "2026-06-07", "price": 300000.0, "url": "a", "source": "otodom"},
    {"date": "2026-06-02", "price": None, "url": None, "source": "olx", "status": "archived"},
    {"date": "2026-06-02", "price": None, "url": None, "source": "olx", "status": None},
]

def _uneven_records():
    return [{"type": "flat", "observations": [dict(o) for o in UNEVEN_OBSERVATIONS]},
            {"type": "house", "observations": []}, {"type": "flat"},
            {"type": "flat", "observations": [{"price": 1, "url": "c"}]},
            {"type": "flat", "observations": [{"date": None, "price": 1, "url": "d"}]}]

@pytest.mark.parametrize("name", ["history.json", "history.json.gz"])
@pytest.mark.parametrize("schema", [1, 2])
def test_history_formats_round_trip_exactly(tmp_path, name, schema):
    records = _uneven_records()
    path = tmp_path / name
    history.save(path, records, schema=schema)
    canonical = lambda value: json.dumps(value, sort_keys=True)
    assert canonical(history.load(path)) == canonical(_uneven_records())
    assert canonical(records) == canonical(_uneven_records())

def test_unchanged_daily_observations_share_one_run():
    days = ["2026-06-01", "2026-06-04", "2026-06-07"]
    records = [{"observations": [{"date": d, "price": 1, "url": "a"} for d in days]}]
    assert history.observed_days(records) == days
    packed = history.pack_record(records[0], {d: n for n, d in enumerate(days)})
    assert packed["observed"]["runs"] == [[0, 3, [0]]]

def test_rollback_setting_writes_the_legacy_list(tmp_path, monkeypatch):
    path = tmp_path / "history.json"
    monkeypatch.setenv("RENTGEN_HISTORY_SCHEMA", "1")
    history.save(path, _uneven_records())
    assert json.loads(path.read_text()) == _uneven_records()
    monkeypatch.setenv("RENTGEN_HISTORY_SCHEMA", "")
    history.save(path, _uneven_records())
    assert json.loads(path.read_text())["schema"] == 2

def test_unknown_history_format_is_refused(tmp_path):
    path = tmp_path / "history.json"
    path.write_text('{"schema": 3, "days": [], "records": []}')
    with pytest.raises(history.HistoryFormatError):
        history.load(path)
