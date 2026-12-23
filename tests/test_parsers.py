import json
import pathlib

from scraper import gratka, nieruchomosci_online as nol, olx, otodom
from scraper.normalize import region_slug

FIX = pathlib.Path(__file__).parent / "fixtures"

def test_otodom_parse_items():
    sa = json.loads((FIX / "otodom_search_ads.json").read_text(encoding="utf-8"))
    rows = otodom.parse_items(sa["items"], "house")
    assert rows
    for r in rows:
        assert r["source"] == "otodom"
        assert r["url"].startswith("https://www.otodom.pl/pl/oferta/")
        assert r["price"] is None or isinstance(r["price"], int)
    assert all(r["type"] in ("house", "flat") for r in rows)

def test_otodom_discards_cross_category_promoted_cards():
    items = [
        {"id": 1, "slug": "right-house", "estate": "HOUSE"},
        {"id": 2, "slug": "promoted-flat", "estate": "FLAT"},
        {"id": 3, "slug": "investment", "estate": "INVESTMENT"},
    ]

    rows = otodom.parse_items(items, "house")

    assert [row["source_id"] for row in rows] == ["1"]
    assert rows[0]["type"] == "house"

def test_otodom_discards_cross_region_promoted_cards():
    def item(ident, province):
        return {
            "id": ident, "slug": f"offer-{ident}", "estate": "HOUSE",
            "location": {"address": {"province": {"name": province}}},
        }

    rows = otodom.parse_items(
        [item(1, "śląskie"), item(2, "warmińsko-mazurskie")],
        "house", region="slaskie")

    assert [row["source_id"] for row in rows] == ["1"]

def test_region_slug_matches_catalog_style():
    assert region_slug("warmińsko-mazurskie") == "warminsko-mazurskie"
    assert region_slug("  Łódzkie ") == "lodzkie"

def test_olx_skips_syndicated_partner_ads():
    state = json.loads((FIX / "olx_state.json").read_text(encoding="utf-8"))
    ads = state["listing"]["listing"]["ads"]
    n_partner = sum(1 for a in ads if (a.get("partner") or {}).get("code") or a.get("externalUrl"))
    rows = olx.parse_ads(ads, "house")
    assert len(rows) == len(ads) - n_partner
    for r in rows:
        assert r["source"] == "olx"
        assert r["url"].startswith("https://www.olx.pl/")
        assert isinstance(r["is_private"], bool)

def test_gratka_parse_cards():
    html = (FIX / "gratka_cards.html").read_text(encoding="utf-8")
    rows = gratka.parse_cards(html, "house")
    assert rows
    for r in rows:
        assert r["source"] == "gratka"
        assert r["url"].startswith("https://gratka.pl")
        assert r["area"] is None or isinstance(r["area"], float)
        assert r["price"] is None or isinstance(r["price"], int)

def test_nieruchomosci_online_parse_offers():
    html = (FIX / "nol_collection.html").read_text(encoding="utf-8")
    rows = nol.parse_offers(nol.extract_offers(html), "house")
    assert rows
    for r in rows:
        assert r["source"] == "nieruchomosci-online"
        assert r["url"].startswith("https://")
        assert r["price"] is None or isinstance(r["price"], int)

def test_nieruchomosci_online_discards_cross_region_offers():
    html = (FIX / "nol_collection.html").read_text(encoding="utf-8")
    offers = nol.extract_offers(html)
    foreign = json.loads(json.dumps(offers[0]))
    foreign["url"] = "https://olsztyn.nieruchomosci-online.pl/dom/999.html"
    foreign["itemOffered"]["address"]["addressRegion"] = "warmińsko-mazurskie"

    rows = nol.parse_offers([offers[0], foreign], "house", region="slaskie")

    assert len(rows) == 1
    assert rows[0]["url"] == offers[0]["url"]

def test_nol_slugify_matches_every_seeded_subdomain():
    """The derived slug has to spell sub-domains exactly as the portal does —
    the hand-curated śląskie list is the ground truth for that."""
    for slug, name in nol.SEED_TOWNS["slaskie"].items():
        assert nol.slugify(name) == slug, f"{name} -> {nol.slugify(name)} != {slug}"

def test_nol_resolve_towns_derives_from_other_portals(tmp_path):
    """A region with no seed list still gets a town list, built from the
    localities the other four portals already returned this run."""
    cache = tmp_path / "nol_towns.json"
    listings = ([{"locality": "Kraków"}] * 3 + [{"locality": "Nowy Sącz"}] * 2
                + [{"locality": "Zakopane"}] + [{"locality": ""}])
    towns = nol.resolve_towns("malopolskie", listings, cache_path=cache)
    assert towns == {"krakow": "Kraków", "nowy-sacz": "Nowy Sącz",
                     "zakopane": "Zakopane"}
    assert list(towns) == ["krakow", "nowy-sacz", "zakopane"]
    assert json.loads(cache.read_text(encoding="utf-8"))["malopolskie"] == towns

def test_nol_resolve_towns_seed_wins_and_survives_a_dead_portal(tmp_path):
    cache = tmp_path / "nol_towns.json"
    towns = nol.resolve_towns("slaskie", [], cache_path=cache)
    assert towns["dabrowa-gornicza"] == "Dąbrowa Górnicza"
    assert len(towns) == len(nol.SEED_TOWNS["slaskie"])
    again = nol.resolve_towns("slaskie", None, cache_path=cache)
    assert again == towns

def test_nol_resolve_towns_skips_powiat_names(tmp_path):
    """Portals leak powiat names into the locality field, always in the
    lowercase adjectival form ('cieszyński'). They are not towns."""
    listings = [{"locality": "cieszyński"}] * 9 + [{"locality": "Cieszyn"}]
    towns = nol.resolve_towns("malopolskie", listings, cache_path=tmp_path / "c.json")
    assert towns == {"cieszyn": "Cieszyn"}

def test_nol_resolve_towns_caps_the_list(tmp_path):
    """Each town costs at least one request per type, so the tail is dropped —
    seeded towns rank above discovered ones."""
    listings = [{"locality": f"Wioska {i}"} for i in range(200)]
    towns = nol.resolve_towns("slaskie", listings,
                              cache_path=tmp_path / "c.json", max_towns=50)
    assert len(towns) == 50
    assert "katowice" in towns
    assert "wioska-199" not in towns

def test_nieruchomosci_online_filters_rentals():
    offers = [
        {"url": "https://x/dom,na-wynajem/1.html", "price": "3000", "itemOffered": {}},
        {"url": "https://x/dom,na-sprzedaz/2.html", "price": "500000", "itemOffered": {}},
    ]
    rows = nol.parse_offers(offers, "house")
    assert len(rows) == 1
    assert "na-sprzedaz" in rows[0]["url"]

def test_nieruchomosci_online_flags_archived():
    offers = [
        {"url": "https://x/dom,na-sprzedaz/1.html", "price": "500000",
         "availability": "https://schema.org/InStock", "itemOffered": {}},
        {"url": "https://x/dom,na-sprzedaz/2.html", "price": "600000",
         "availability": "https://schema.org/OutOfStock", "itemOffered": {}},
    ]
    rows = nol.parse_offers(offers, "house")
    assert [r["archived"] for r in rows] == [False, True]

def test_gratka_image_is_real_photo_not_icon():
    html = (FIX / "gratka_cards.html").read_text(encoding="utf-8")
    rows = gratka.parse_cards(html, "house")
    imgs = [r["image"] for r in rows if r["image"]]
    assert imgs, "expected at least one gratka photo"
    for src in imgs:
        assert src.startswith("http") and not src.endswith(".svg")
        assert "nuxt-assets" not in src

def _ads_without_address_city():
    path = FIX / "otodom_ads_without_address_city.json"
    return json.loads(path.read_text(encoding="utf-8"))["items"]

def test_otodom_reads_town_and_district_from_reverse_geocoding():
    rows = otodom.parse_items(_ads_without_address_city(), "house", region="slaskie")
    assert [(r["locality"], r["district"], r["street"]) for r in rows] == [
        ("Gliwice", "Szobiszowice", "ul. Kłosista"),
        ("Gliwice", "Ostropa", "Wincentego witosa")]

def test_otodom_address_town_wins_over_reverse_geocoding():
    ad = _ads_without_address_city()[0]
    ad["location"]["address"]["city"] = {"name": "Zabrze"}
    assert otodom.parse_items([ad], "house", region="slaskie")[0]["locality"] == "Zabrze"

def test_otodom_region_filter_uses_reverse_geocoding_without_address_province():
    ad = _ads_without_address_city()[0]
    ad["location"]["address"].pop("province")
    assert otodom.parse_items([ad], "house", region="slaskie")
    assert not otodom.parse_items([ad], "house", region="opolskie")

def test_otodom_logs_only_field_names_of_an_ad_without_a_town():
    ad = _ads_without_address_city()[0]
    ad["location"]["reverseGeocoding"] = {"places": [{"label": "Gliwice"}]}
    stats, messages = {}, []
    otodom._note_townless_ad(stats, [ad])
    otodom._log_towns(stats, [{"locality": None}], messages.append)
    assert "0/1 ads name a town" in messages[0]
    assert '"places": [{"label": "str"}]' in messages[1]
    assert "Gliwice" not in messages[1] and "Kłosista" not in messages[1]
