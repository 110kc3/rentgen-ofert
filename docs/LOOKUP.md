# Portal-link lookup

Someone who has already found an ad on Otodom, OLX, Gratka, Morizon or
nieruchomosci-online can see that ad's history without searching the regional grid.
There are four ways in, and all of them read the same public index:

1. **`sprawdz.html`.** Paste a link. The check starts at once when the pasted text is a
   portal ad. The result shows the price, the facts, **Zapisz** and a button that opens
   the full card. Then comes one plain sentence (`RentgenLookup.headline`), e.g. "Na rynku
   od 263 dni · cena obniżona 1 raz, łącznie o 5,7% (39 000 zł) · wystawione ponownie
   1 raz." Optionally a hint about room to negotiate follows (`leverage`). Then come the
   status, "on the market since", the *first recorded* price with its date, the change
   since then, the highest recorded price if different, and the portals. A note says
   that prices are recorded from the first observation and earlier changes are unknown.
   Links like `sprawdz.html?u=<ad URL>` can be shared. The home page field accepts the
   same links and opens this address.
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

## Deed range on the link check

For a flat with a known area and town, the page reads `rcnstats.json` of the region
through `RentgenStorage.resolve`. It shows the 25th to 75th percentile of deed prices
for the town and size band, the number of deeds and the last deed date. The lookup
does not know the market of an ad, so the range is labelled "rynek wtórny". Fewer than
30 deeds and a delayed register each add a caveat. Houses get "Dla domów nie mamy
wiarygodnych cen z aktów."

## Saved offers and searches

`site/saved.js` (`RentgenSaved`) keeps the buyer's list in `localStorage` only:

- `rentgen.saved.v1`: `{v:1, items:[{id,url,region,type,title,town,area,rooms,price,image,savedAt,note,status,seen}]}`.
  `id` is the portal key, or `url:<address>` when the link has no key. `status` is
  `todo`, `viewed` or `rejected`. `seen` is `null` or `{p,gone,sold,rl}`, plus
  `missing:true` after the user acknowledges a missing ad.
- `rentgen.searches.v1`: `{v:1, items:[{id,region,label,snapshot,keys,at}]}`. A new search
  holds at most 3,000 key hashes. An acknowledged search may grow to 6,000, because
  dropping current keys would show the same offers as new every day.

Every entry is rebuilt field by field on read, write and import. Unknown fields and
addresses other than `http(s)` are dropped, so land-register data cannot get in through
a listing. Every write returns `false` when storage is full or blocked.

`refresh` runs `RentgenLookup.find` for each item and downloads the manifest and each
shard once. It takes the match whose `c` equals the saved address. Without one it takes a
current match of the same type with the area within 1 m², and then an archived match.
It compares the match with `seen`, or with the saved price when `seen` is `null`. It
never writes. Only `acknowledge` moves `seen`, so a change stays visible until the user
marks it. An offer saved from a region page has `seen: null`: the page does not know the
relisting count that the lookup uses.

Result states without a change to acknowledge:

- `untracked`: the link has no portal key.
- `unavailable`: the lookup no longer lists the region of the saved offer. This is not
  reported as a missing ad.
- `failed`: this shard did not load. If nothing loads, `refresh` rejects.

An ad that is not in the data yet can be saved from the link check. The list reports it
when the ad appears. It also reports an acknowledged missing ad that returns. When the
card address has no portal key, the link check saves the pasted link, because only a link
with a key can be followed.

A note that cannot be stored stays in its field and is tried again on the next change.

`zapisane.html` shows the list, notes, comparison and backup. `index.html` shows up to
three changes. The browser never sends the list anywhere.

## Deep links into a region

`region/<slug>/?o=<card URL>` opens the offer view of that current card over the list.
`region/<slug>/?a=<detail_key>` does the same for an archived history. Closing the view
returns to the list. If a link outlives its card, the page says that the listing is no
longer in the current data.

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

`tests/test_saved.py` runs `tests/saved.cjs`: change rules, match choice, acknowledgement,
full, blocked and corrupt storage, searches, export and import.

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
