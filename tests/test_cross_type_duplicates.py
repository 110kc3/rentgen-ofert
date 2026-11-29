"""Gratka/Morizon development cards must not crash the raw-scrape URL check.

Production runs 45659695286 and 45737436254 (2026-11-25/26) failed because
https://www.morizon.pl/inwestycja/nowe-piekary-12510#premisesTable, a mixed
house-and-flat development, was served by both the house and the flat search.
Offline: both searches are driven by a fake session.
"""
import pytest

from scraper import gratka, morizon
from scraper.normalize import require_unique_urls

MORIZON_DEVELOPMENT = "/inwestycja/nowe-piekary-12510#premisesTable"
GRATKA_DEVELOPMENT = ("/nieruchomosci/inwestycje-deweloperskie/"
                      "adatex-s-a-osiedle-kaskada/ok/30335#premisesTable")


def _card(href, area):
    return (f'<div data-cy="card"><a data-cy="propertyUrl" href="{href}"></a>'
            f'<span data-cy="cardPropertyInfoArea">{area} m²</span></div>')


class PageResp:
    status_code = 200

    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        pass


class SharedDevelopmentSession:
    """Each type's search serves its own ad plus the same development card."""

    def __init__(self, development_href):
        self.development_href = development_href

    def get(self, url, **kw):
        if "page=" in url:
            return PageResp("")
        typ = "house" if "/dom" in url else "flat"
        area = 174 if typ == "house" else 91
        return PageResp(_card(f"/{typ}-own-ad-1", area)
                        + _card(self.development_href, area))


@pytest.mark.parametrize("module, development_href", [
    (morizon, MORIZON_DEVELOPMENT),
    (gratka, GRATKA_DEVELOPMENT),
])
def test_development_served_by_both_types_is_kept_once(module, development_href):
    listings = module.scrape(max_pages=5, delay=0, log=lambda *a: None,
                             banded=False,
                             session=SharedDevelopmentSession(development_href))

    require_unique_urls(listings, "raw scrape")
    development = [x for x in listings if x["url"].endswith(development_href)]
    assert [x["type"] for x in development] == ["house"]
    assert {x["type"] for x in listings} == {"house", "flat"}
    assert len(listings) == 3
