# rentgen-ofert

A buyer's notebook for homes for sale in Poland. It joins the ads of five portals, compares each offer
with similar offers and official deed prices, and shows what changed since the last visit.

- **Search:** one card for each property, filters in one row, and **Warto sprawdzić**, a strict list of flats
  that are cheaper than similar offers nearby ([rule](docs/COMPARISON.md)).
- **Offer view:** comparison with similar offers, price history, questions to ask and
  [negotiation arguments](docs/NEGOTIATION.md).
- **Zapisane:** saved offers and searches with changes, notes and a comparison table. The list stays in the
  browser. Optional encrypted [sync](docs/SYNC.md) uses a secret link, without an account.

- **Cross-portal aggregation:** Normalizes and de-duplicates sale listings from Otodom, OLX, Gratka, Morizon, and Nieruchomości-online.
- **RCN transaction benchmarks:** Integrates official GUGiK Rejestr Cen Nieruchomości transaction data to compare asking prices with actual closed deals.
- **Price drops & relistings:** Tracks asking price history, delistings, and reappearing listings over time.
- **Look up an ad you already found:** paste an Otodom, OLX, Gratka, Morizon or n-online link at `sprawdz.html`, share it to the installed web app on Android, use the bookmarklet, or install the [browser extension](extension/README.md) for a panel on the ad page ([details](docs/LOOKUP.md)).
- **Static architecture:** GitHub Pages without a build step, with a Leaflet map and a private KW (*księga wieczysta*) viewer. Only the optional sync uses a service.
- **Documentation:** [`TODO.md`](TODO.md) · [`POLAND_ROLLOUT.md`](POLAND_ROLLOUT.md) · [`docs/`](docs/)

**Status:** Śląskie and Opolskie are published. Coverage remains partial: OLX is
blocked on GitHub-hosted runners and Otodom/Morizon coverage is partial. See
[`TODO.md`](TODO.md) and the latest [audits](docs/audits/) for current counts.

The `Publication freshness` workflow runs `python3 -m scripts.check_freshness`
every six hours and fails when an enabled region has not published within its
cadence, so a silent freeze shows as a red run instead of green no-op updates.

Map coordinates are best effort. Geocoding asks the GUGiK UUG service once per
address, without retries, and counts failed attempts towards `RENTGEN_GEO_MAX`
(default 500). After five consecutive failures it asks for one control town
(Warszawa). If the service finds it, only the addresses were bad and the run
continues; if not, geocoding stops. It also stops after `RENTGEN_GEO_BUDGET_MIN`
minutes (default 10), and logs the reason. Failed requests and answers without a
`results` field are not cached, so the next run asks again. Listings without a cached location
publish without coordinates. The word `ul.` or `ulica` is removed from a street before the lookup,
because the geocoder rarely finds a street with it.

Every publication records how many ads of each source name their town
(`meta.towns`). The validator warns below 80%. It refuses publication only when a
source that had at least 80% in the previous publication falls below 50%.

## Quick Start

```bash
.venv/bin/pip install -r scraper/requirements-lock.txt
.venv/bin/pytest -q
```

`scraper/requirements.txt` and `scraper/requirements-test.txt` give the permitted ranges.
`scraper/requirements-lock.txt` gives the exact versions that every workflow (Python 3.12)
and the Pi (Python 3.11.2) install. To update it, install the ranges in a new virtual
environment, run the suite, and copy the versions from `pip freeze`. Two versions of
`soupsieve` are listed because 3.0.2 and later need Python 3.11.5.

The test suite is offline. A local preview needs scraped data first; the scraper
contacts the live portals (limit it with `RENTGEN_MAX_PAGES` and `RENTGEN_DELAY`;
Otodom alone can be capped with `RENTGEN_OTODOM_MAX_PAGES`, default 300):

```bash
RENTGEN_REGION=slaskie RENTGEN_MAX_PAGES=3 RENTGEN_DELAY=0.3 python -m scraper.main
node scripts/update-summary.mjs
python -m scripts.build_lookup
python -m http.server 8000 -d site
```

Then open `http://localhost:8000/region/slaskie/`.

Browser check of the main buyer steps on that preview (needs Playwright; the optional
`region=count` pairs also check the number of **Warto sprawdzić** offers):

```bash
.venv/bin/python tests/check_buyer_browser.py http://localhost:8000
```

The social card `site/og.png` is rendered from `scripts/og-card.html`:

```bash
npx playwright screenshot --viewport-size=1200,630 scripts/og-card.html site/og.png
```
