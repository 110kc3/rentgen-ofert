# Portal-link lookup

Someone who has already found an ad on Otodom, OLX, Gratka, Morizon or
nieruchomosci-online can see that ad's history without searching the regional grid.
There are four ways in, and all of them read the same public index:

1. **`sprawdz.html`.** Paste a link. The result opens with one plain sentence
   (`RentgenLookup.headline`), e.g. "Na rynku od 263 dni · cena obniżona 1 raz,
   łącznie o 5,7% (39 000 zł) · wystawione ponownie 1 raz." (on the market for 263
   days, price cut once by 5.7% in total, relisted once). Optionally a hint about
   room to negotiate follows (`leverage`). Then come the current price, the
   *first recorded* price with its date, the change since then, the highest recorded
   price if different, "on the market since", the status and the portals. A note
   says that prices are recorded from the first observation and earlier changes
   are unknown. A button opens the full card. Links like `sprawdz.html?u=<ad URL>`
   can be shared.
2. **Android share target.** `manifest.webmanifest` declares a GET `share_target`
   at `sprawdz.html` (`title`, `text`, `url`). After "Add to home screen" or
   "Install app" in Chrome, **Share → Rentgen** from a portal app or browser opens the
   result. The first `http(s)` link in any of the three parameters is used, because
   apps often put the link inside `text`. iOS has no web share target, so iPhone
   users paste the link instead.
3. **Bookmarklet** on `sprawdz.html`: opens `sprawdz.html?u=<current tab URL>` in a
   new tab.
4. **Browser extension** in [`extension/`](../extension/README.md): on a tracked ad,
   a small panel with the same headline. On an untracked ad, only a grey "–" badge
   on the toolbar icon, with no panel.

## Deep links into a region

`region/<slug>/?o=<card URL>` shows only that current card, with its offers and
history expanded. `region/<slug>/?a=<detail_key>` does the same for an archived
history. A banner offers **Pokaż wszystkie oferty** (show all listings), which
drops the parameter. Any filter change also leaves the single-card view. If a
link outlives its card, the page says the listing is no longer in the current
data and points back to the lookup.

## Ad identity

A key is `<portal>:<ad id>`, taken from the URL path only. Query strings, fragments,
slugs, `www.`/`m.` hosts and language prefixes are ignored:

| Portal | Key | Path pattern |
|---|---|---|
| Otodom | `otodom:4Ehz0` | `-ID4Ehz0` |
| OLX | `olx:1dHMjx` | `-ID1dHMjx.html` |
| Gratka | `gratka:49832723` | `/ob/49832723` |
| Morizon | `morizon:2048437868` | `mzn2048437868` |
| nieruchomosci-online (any subdomain) | `nol:27014097` | `/27014097.html` |

Hosts must be the portal domain or one of its subdomains. `scripts/build_lookup.py`
(`portal_key`) and `site/lookup.js` (`portalKey`) implement the same rules. Both are
checked against `tests/fixtures/lookup_keys.json`.

## Index format

`python -m scripts.build_lookup` runs in `deploy.yml` after the data overlay. It
reads every catalog region that has `site/data/<slug>/manifest.json` (legacy and
schema-3 payloads) and writes `site/lookup/`. The new directory is staged first,
then swapped in with a rename. It is not committed and is not part of the regional
payload hash.

`lookup/manifest.json` (schema 1):

```json
{"schema":1,"v":"<20 hex>","shards":32,"keys":8230,
 "regions":[{"slug":"opolskie","label":"woj. opolskie","updated":"…","cards":5158}]}
```

`lookup/NNN.json` maps keys to arrays of matches. The shard number is
FNV-1a(key) % `shards`, the same hash the payload uses. There are 16 to 1,024
shards, doubled until a shard is about 120 KB. Each match has:

- `r`: the region slug.
- `c`: the card URL, for a current card, or `a`: the `detail_key`, for an archived
  history.
- `s`: a summary with `ti` title, `ty` type, `lc` locality, `ar` area, `rm` rooms,
  `fs` first seen, `p` current or last price, `p0` first observed price, `p0d` its
  date, `pmax` highest price, `pc` price changes, `rl` relistings, `dl` delisting date, `sd`
  sold according to RCN, and `src` sources.

`p0`, `p0d`, `pmax` and `pc` describe one offer: the ad whose price is shown, plus the
ads it replaced (relistings). Other simultaneous offers at a different price are not a
price change. When the timeline has no price for the shown ad, `p0`, `p0d`, `pmax` and
`pc` are absent.

Every URL a card has seen is indexed: its own URL, other portals' offers and the
URLs in its timeline. An old link from before a relisting therefore still finds
the property. When one key matches several histories, current cards come first.

Measured on Opolskie data from December 13: 5,158 cards (4,272 current and 886
archived) gave 8,230 keys in 32 shards, 2.7 MB in total. One lookup fetches the
manifest and one shard of about 85 KB.

## Limits

- Coverage is what the pipeline already scrapes: published regions only, sale
  houses and flats only. Otodom and OLX coverage is partial (see `meta.json`
  coverage). A miss explains these reasons and lists the regions with their data
  dates.
- New ads appear after the next publication of their region.
- Regions served from external versioned storage (`storage` in the catalog) are not
  indexed yet. The builder reads only Pages-overlaid `site/data/<slug>`.
- Shortened app links that hide the portal URL (redirect services) cannot be
  resolved in the browser. They are reported as an unsupported portal.

## Privacy

The browser computes the key locally and downloads the public manifest and one
shard. The ad URL itself is never sent anywhere. GitHub Pages sees an ordinary
request for one of the shard files.

## Verification

`tests/test_lookup.py` covers the key vectors in Python and Node, the builder (all
URL sources, the archive, summaries, atomic replacement, unpublished regions),
the browser client against a built index (found, archived, missing, unsupported,
non-ad and broken index), and extension packaging and copy identity.

On December 13, a local Chromium (Playwright) check on the real Opolskie data passed
for: a current Otodom ad with a price drop, a shared-text archived n-online ad, a
Morizon alternate offer resolving to an n-online card, a miss, a non-ad link, the
bookmarklet, the single-card deep link with its timeline loaded, "show all", a
stale deep link and the plain region page. There were no console errors. The share
target still needs a check on a real Android device after deployment.
