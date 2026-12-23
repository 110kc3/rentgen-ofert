"""geo: EPSG:2180 -> WGS84 transform, geocode cache, listing attach. Offline."""
import json

import pytest
import requests

from scraper import geo, main, net

TODAY = "2026-07-07"

def test_to_wgs84_known_points():
    lat, lon = geo.to_wgs84(475336.0325, 270285.1244)
    assert abs(lat - 50.299) < 0.005 and abs(lon - 18.654) < 0.005
    lat, lon = geo.to_wgs84(496693.2134, 186859.4546)
    assert abs(lat - 49.549) < 0.005 and abs(lon - 18.954) < 0.005

class FakeResp:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload

class FakeSession:
    """Returns a street hit for 'Gliwice, Polna', a town hit for 'Gliwice',
    and a miss for anything else. Counts calls."""
    def __init__(self):
        self.calls = []

    def get(self, url, params=None, **kw):
        addr = params["address"]
        self.calls.append(addr)
        if addr == "Gliwice, Polna":
            return FakeResp({"results": {"1": {
                "street": "Polna", "teryt": "246601",
                "x": "476458.9563", "y": "269949.1121"}}})
        if addr == "Gliwice":
            return FakeResp({"results": {"1": {
                "street": None, "teryt": "246601",
                "x": "475336.0325", "y": "270285.1244"}}})
        return FakeResp({"results": None})

def _listing(loc="Gliwice", street=None):
    l = {"locality": loc}
    if street:
        l["street"] = street
    return l

def test_attach_precision_and_fallback():
    ls = [_listing(street="Polna"), _listing(), _listing("Wymyślin")]
    cache = {}
    s = FakeSession()
    new, located = geo.attach(ls, cache, s, today=TODAY, max_new=99, delay=0,
                              teryt_prefix="24")
    assert located == 2
    assert ls[0]["llp"] == "s" and ls[1]["llp"] == "t"
    assert ls[0]["ll"] != ls[1]["ll"]
    assert "ll" not in ls[2]
    assert cache["24|wymyslin"]["ll"] is None
    assert s.calls.index("Gliwice") < s.calls.index("Gliwice, Polna")

    s2 = FakeSession()
    new2, located2 = geo.attach(ls, cache, s2, today=TODAY, max_new=99, delay=0,
                                teryt_prefix="24")
    assert new2 == 0 and s2.calls == [] and located2 == 2

def test_miss_retried_after_expiry():
    cache = {"24|wymyslin": {"ll": None, "d": "2026-01-01"}}
    s = FakeSession()
    geo.attach([_listing("Wymyślin")], cache, s, today=TODAY,
               max_new=99, delay=0, teryt_prefix="24")
    assert s.calls == ["Wymyślin"]

def test_budget_cap():
    ls = [_listing("Gliwice"), _listing("Wymyślin")]
    s = FakeSession()
    new, _ = geo.attach(ls, cache={}, session=s, today=TODAY, max_new=1,
                        delay=0, teryt_prefix="24")
    assert new == 1 and len(s.calls) == 1

def test_cache_roundtrip(tmp_path):
    p = tmp_path / "geo.json"
    geo.save(p, {"24|gliwice": {"ll": [50.3, 18.65], "p": "t", "d": TODAY}})
    assert geo.load(p)["24|gliwice"]["ll"] == [50.3, 18.65]
    assert geo.load(tmp_path / "missing.json") == {}

class AmbiguousSession:
    """The service's first textual match is deliberately in the wrong region."""
    def __init__(self):
        self.calls = []

    def get(self, url, params=None, **kw):
        self.calls.append(params["address"])
        return FakeResp({"results": {
            "1": {"teryt": "066301", "street": None,
                  "x": "750000", "y": "400000"},
            "2": {"teryt": "247501", "street": None,
                  "x": "475336.0325", "y": "270285.1244"},
            "3": {"teryt": "126101", "street": None,
                  "x": "560000", "y": "245000"},
        }})

def test_lookup_selects_candidate_by_teryt_prefix():
    entry = geo._lookup(AmbiguousSession(), "Sosnowiec", None, TODAY,
                        teryt_prefix="24")
    assert entry["teryt"] == "247501"
    assert entry["ll"] == list(geo.to_wgs84(475336.0325, 270285.1244))

def test_cache_keys_isolate_same_named_places_between_regions():
    cache = {}
    session = AmbiguousSession()
    slaskie = [_listing("Sosnowiec")]
    malopolskie = [_listing("Sosnowiec")]
    geo.attach(slaskie, cache, session, today=TODAY, max_new=5, delay=0,
               teryt_prefix="24")
    geo.attach(malopolskie, cache, session, today=TODAY, max_new=5, delay=0,
               teryt_prefix="12")
    assert cache["24|sosnowiec"]["teryt"].startswith("24")
    assert cache["12|sosnowiec"]["teryt"].startswith("12")
    assert slaskie[0]["ll"] != malopolskie[0]["ll"]

def test_no_candidate_in_requested_region_is_cached_as_a_miss():
    entry = geo._lookup(AmbiguousSession(), "Sosnowiec", None, TODAY,
                        teryt_prefix="32")
    assert entry == {"ll": None, "d": TODAY}

class FailingSession:
    def __init__(self):
        self.calls = []

    def get(self, url, params=None, **kw):
        self.calls.append(params["address"])
        raise requests.ConnectionError("geocoder down")

class IntermittentSession(FakeSession):
    def __init__(self, success_every):
        super().__init__()
        self.success_every = success_every

    def get(self, url, params=None, **kw):
        response = super().get(url, params, **kw)
        if len(self.calls) % self.success_every:
            raise requests.Timeout("slow geocoder")
        return response

def _street_listings(count):
    return [_listing(street=f"Testowa {number}") for number in range(count)]

def _cached_town():
    return {"24|gliwice": {"ll": [50.3, 18.65], "p": "t", "d": "2026-01-01"}}

def test_geocoder_outage_stops_early_and_keeps_town_coordinates():
    listings = _street_listings(3000) + [_listing("Wymyślin")]
    cache = _cached_town()
    session = FailingSession()
    messages = []
    new, located = geo.attach(listings, cache, session, today=TODAY, delay=0,
                              teryt_prefix="24", log=messages.append)
    assert len(session.calls) == geo.MAX_CONSECUTIVE_FAILURES + 1
    assert session.calls[-1] == geo.CONTROL_TOWN
    assert new == 0 and located == 3000
    assert cache == _cached_town()
    assert "ll" not in listings[-1]
    log = "\n".join(messages)
    assert "stopped early, 5 consecutive UUG failures" in log
    assert "ConnectionError: geocoder down" in log

def test_failed_attempts_count_towards_max_new():
    session = IntermittentSession(success_every=2)
    cache = _cached_town()
    new, _ = geo.attach(_street_listings(100), cache, session, today=TODAY,
                        max_new=20, delay=0, teryt_prefix="24")
    assert len(session.calls) == 20
    assert new == 10
    assert len(cache) == 11

def test_intermittent_failures_do_not_stop_the_run_and_are_retried_later():
    listings = _street_listings(30)
    cache = _cached_town()
    messages = []
    geo.attach(listings, cache, IntermittentSession(success_every=3),
               today=TODAY, delay=0, teryt_prefix="24", log=messages.append)
    assert len(cache) == 11
    assert not any("stopped early" in message for message in messages)
    recovered = FakeSession()
    geo.attach(listings, cache, recovered, today=TODAY, delay=0,
               teryt_prefix="24")
    assert len(recovered.calls) == 20
    assert len(cache) == 31

def test_time_budget_stops_a_slow_geocoder():
    session = FakeSession()
    messages = []
    clock = iter(range(0, 10000, 20)).__next__
    new, _ = geo.attach(_street_listings(100), _cached_town(), session,
                        today=TODAY, delay=0, teryt_prefix="24", budget_s=100,
                        clock=clock, log=messages.append)
    assert new == len(session.calls) == 4
    assert "100s time budget used; 96 planned lookups left" in messages[0]

@pytest.mark.parametrize("payload", [
    [], {"results": {"1": {"teryt": "246601"}}}])
def test_malformed_response_is_a_failure_not_a_cached_miss(payload):
    class MalformedSession:
        def get(self, *args, **kwargs):
            return FakeResp(payload)

    cache = {}
    new, located = geo.attach([_listing()], cache, MalformedSession(),
                              today=TODAY, delay=0, teryt_prefix="24")
    assert (new, located, cache) == (0, 0, {})

def test_scraper_geocodes_without_the_portal_retry_ladder(tmp_path, monkeypatch):
    requested_retries = []

    def refuse(adapter, request, **kwargs):
        requested_retries.append(adapter.max_retries.total)
        raise requests.ConnectionError("geocoder down")

    monkeypatch.setattr(net.HTTPAdapter, "send", refuse)
    monkeypatch.setattr(main, "GEO_CACHE", tmp_path / "geo.json")
    listings = _street_listings(50)
    assert main.locate_listings(listings, TODAY) == 0
    assert requested_retries == [0] * (geo.MAX_CONSECUTIVE_FAILURES + 1)
    assert geo.load(tmp_path / "geo.json") == {}

class BadAddressSession(FakeSession):
    def get(self, url, params=None, **kw):
        address = params["address"]
        if address == geo.CONTROL_TOWN:
            self.calls.append(address)
            return FakeResp({"results": {"1": {"x": "637000", "y": "486000"}}})
        if "Testowa" in address:
            self.calls.append(address)
            return FakeResp({"results": {"1": {"teryt": "246601", "x": None, "y": None}}})
        return super().get(url, params, **kw)

def test_addresses_that_always_fail_do_not_block_the_next_ones():
    listings = _street_listings(12) + [_listing(street="Polna")]
    session = BadAddressSession()
    cache = _cached_town()
    messages = []
    new, _ = geo.attach(listings, cache, session, today=TODAY, delay=0,
                        teryt_prefix="24", log=messages.append)
    assert new == 1
    assert listings[-1]["llp"] == "s"
    assert session.calls.count(geo.CONTROL_TOWN) == 2
    assert set(cache) == {"24|gliwice", "24|gliwice|polna"}
    assert not any("stopped early" in message for message in messages)

def test_response_without_results_is_not_a_cached_miss():
    class ErrorBody:
        def get(self, *args, **kwargs):
            return FakeResp({"error": "temporary"})

    cache = {}
    geo.attach([_listing()], cache, ErrorBody(), today=TODAY, delay=0, teryt_prefix="24")
    assert cache == {}

@pytest.mark.parametrize("street", ["ul. Polna", "ul.Polna", "UL Polna", "ulica Polna", "Polna"])
def test_street_word_is_not_sent_to_the_geocoder(street):
    session = FakeSession()
    listing = _listing(street=street)
    geo.attach([listing], {}, session, today=TODAY, delay=0, teryt_prefix="24")
    assert session.calls == ["Gliwice", "Gliwice, Polna"]
    assert listing["llp"] == "s"

def test_street_word_reuses_the_cached_street_and_keeps_similar_names():
    session = FakeSession()
    cache = {}
    geo.attach([_listing(street="Polna")], cache, session, today=TODAY, delay=0, teryt_prefix="24")
    session.calls.clear()
    geo.attach([_listing(street="ul. Polna")], cache, session, today=TODAY, delay=0, teryt_prefix="24")
    assert session.calls == []
    assert geo.street_name("Ulanowska") == "Ulanowska"
