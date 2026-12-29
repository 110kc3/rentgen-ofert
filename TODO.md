# Current queue — rentgen-ofert

Updated 2026-12-29. This file owns accepted work and the next-session handoff.
[Development history](docs/HISTORY.md) preserves the former diary and unselected
ideas. [POLAND_ROLLOUT.md](POLAND_ROLLOUT.md) owns expansion and capacity gates;
its historical task lists do not authorize additional work.

## Completed — 2026-12-29 redesign: a buyer's notebook

The owner asked to reinvent the project, make it useful and fix the UI, and then selected sync between
devices on Cloudflare.

- [x] **New front end.** Home, search, offer view, saved offers, link check and statistics share one design
  for phone and desktop, light and dark. `app.js` is split into plain script files without a build step.
  Old links (`?f=`, `?o=`, `?a=`, `?region=`, share target, bookmarklet) still work.
- [x] **Honest comparison.** The "vs RCN" percentage is gone: the median secondary flat in Śląskie asks 25%
  more than the deed median, so almost every flat looked too expensive. Offers are compared with similar
  offers within 1.5 km. On the December 29 data, 47% of the Śląskie flat groups and 26% in Opolskie have
  enough data. **Warto sprawdzić** gives 273 groups in Śląskie and 15 in Opolskie.
  Rule: [docs/COMPARISON.md](docs/COMPARISON.md).
- [x] **Return loop.** Saved offers and searches with changes since the last visit.
- [x] **Sync service.** `rentgen-sync` runs on Cloudflare (Durable Objects, free plan) with end-to-end
  encryption: [docs/SYNC.md](docs/SYNC.md). Two clients gave the same result against the live service.
- [ ] **Owner check on real devices.** Create a sync link on a phone and open it on a laptop. Also check the
  heading font and the bottom bar on that phone.
- [ ] **Validation gate, January 31, 2027.** Decide whether buyers return to **Zapisane**. This needs item 6
  (usage counting) first. Without evidence of use, do not add accounts or e-mail alerts.

Known limits: the index has no photo for about 36% of offers, so these cards show text only. A warning about
a share sale can be wrong when an address or floor looks like a fraction. The condition and the legal status
of a flat are not in the data.

## Current — 2026-12-14

Last completed slice: the owner selected items 1–4 of the December 13 pre-launch
review and moved the rest to the queue below. The full offline suite passes locally.

- [x] **1 — Negotiation redesign.** `site/negotiation.js` gives a verdict, buyer
  arguments as usable sentences (strongest first), an indicative first offer with
  "how we calculated it", a collapsed list of what favours the seller, warnings
  and **Kopiuj argumenty**. New levers: a cheaper offer of the same property on
  another portal, time on market compared with the typical time to sale, the
  property's own last notarial sale, and developer advice for the primary market.
  Implausible "cuts" (30% or more) are flagged as likely data errors. Rules and
  thresholds: [docs/NEGOTIATION.md](docs/NEGOTIATION.md).
- [x] **2 — Plain-language lookup result.** It opens with one sentence
  (`RentgenLookup.headline`) and a room-to-negotiate hint (`leverage`). Rows
  showing zero changes are gone.
- [x] **3 — History label.** The result shows the "first recorded price" with its
  date (new `p0d` in the index), plus a note that earlier changes are unknown and
  what "on the market since" means. The card's price trail reads "zanotowane
  ceny" (recorded prices).
- [x] **4 — Quieter extension (0.2.0).** The panel appears only on tracked ads.
  The toolbar badge shows ✓ for tracked and – for untracked ads, with no panel.

Checked in Chromium on Opolskie data (lookup, deep link, negotiation on four
cards, the unpacked extension with its badge). Verification pending: the deploy
of this push.

### Accepted next work (owner-selected December 14)

- [ ] **5 — Chrome Web Store submission (owner action).** Developer account (one-off
  fee), the 0.3.0 zip from `python -m scripts.package_extension`, real screenshots,
  `extension/PRIVACY.md` and the permission reasons. Done when: the listing is live
  and the extension README links to it instead of developer-mode install.
- [ ] **6 — Basic usage counting.** Count lookups (hit or miss) and extension
  panel views without cookies or ad URLs, e.g. GoatCounter events. Update both
  privacy statements first. Provider choice is an owner decision. Done when:
  weekly lookups and hit rate are visible, with a dated validation gate
  recorded here.
- [x] **7 — Otodom flat coverage (closed: refused).** Try `RENTGEN_OTODOM_BANDS=1` locally to see
  whether price bands recover the ~5,200 ads lost to repeated pages. Done
  when: Otodom flat coverage is at least 95% of the stated total within the run
  budget, so fewer in-region links miss.
  **In progress (December 14):** the Pi is now 403'd by Otodom's CDN on the first
  request, so the read-only **Otodom band probe** workflow measures it on GitHub
  runners (run
  [49329733442](https://github.com/110kc3/rentgen-ofert/actions/runs/49329733442),
  queued behind the Śląskie scrape). The production log shows the loss is the deep
  tail (pages 201–252 yield 10–28 new of 72, against about 60 before page 150), which bands
  avoid. Decision rule and results: [docs/OTODOM_BANDS.md](docs/OTODOM_BANDS.md).
  **Probe result (December 15): refused, so bands stay off.** The ten price bands
  partition the 18,086 stated flats exactly. Walking the 400–500k band was refused
  with HTTP 405 at page 29, matching August's refusals of filtered deep paging.
  Coverage stays at about 70% of stated Otodom flats. A narrower-band probe (each
  band under about 28 pages) is the only untested variant; it is not accepted work.
- [ ] **8 — Android share-target check (owner, real device).** Install the site
  from Chrome, then Share → Rentgen from the Otodom app. Done when: the result opens.
  Record the Android/Chrome version.

- [x] **9 — Extension on phones (0.3.0, owner request December 14).** The same
  folder now loads in Firefox, including Firefox for Android: a Firefox background
  list, a gecko id, the no-data-collection declaration, and badge calls skipped where
  unsupported. On narrow screens the panel is full width, with larger touch targets.
  The packager enforces the Firefox keys. Checked in Chromium at 390 px on a real
  Opolskie ad key; Firefox itself was not run here.
- [ ] **10 — Firefox add-on listing (owner action).** Submit
  `dist/rentgen-ofert-extension-0.3.0.zip` to addons.mozilla.org (free; reuse
  `extension/PRIVACY.md` and the permission reasons). Done when: it installs from
  Firefox for Android and the panel shows on a tracked Otodom ad on a real phone.
  Then link the listing from `sprawdz.html` and the extension README.

- [x] **11 — R2 storage rehearsal (owner-selected December 14).** The owner chose
  the Cloudflare R2 free tier, created `rendgen-bucket` with CORS and an r2.dev
  read URL, and the keys are repository secrets. `scripts/remote_storage.py`
  publishes, verifies every public byte and switches the pointer only if it has
  not moved. It rolls back and keeps two versions per region. Free-tier guard: at
  most 8 GB stored and 500,000 Class A operations a month, with a usage ledger in
  the bucket. The live Śląskie rehearsal passed: first publish, interrupted
  upload, invalid candidate, stale-pointer refusal, rollback and roll forward.
  Results: [docs/STORAGE.md](docs/STORAGE.md#cloudflare-r2-rehearsal--december-14-2026).
- [ ] **12 — Serve regions from R2 (storage plan step 4; not yet selected).**
  Upload from the update workflow, then make readers use the bucket.
  Prerequisites:
  - a monthly visitor-read check (Cloudflare analytics) that falls back to
    Pages above 50% of the free Class B quota;
  - a "data updated, reload" message when a tab's version has been pruned;
  - preferably a custom domain instead of r2.dev.

  Done when Śląskie is served from R2 with Pages as the fallback. This removes
  the 1 GB Pages ceiling that limits more cities.

- [x] **13 — Private reference photos (owner request December 15).**
  `scripts/photo_archive.py` keeps one 200×200 WebP thumbnail per listing (median
  3.5 KB) in a private R2 bucket, plus its dHash fingerprint. The photos are never
  shown. The photo index lives in `cache/photos_<region>.json.gz` on the data branch.
  Free-tier split: photos 3.5 GB / 250k Class A, public data 4.5 GB / 250k. At most
  3,000 new photos per run. The `update.yml` step never blocks publication and skips
  itself until configured. Details: [docs/PHOTOS.md](docs/PHOTOS.md).
- [x] **14 — Photo bucket (owner action).** Create a private bucket (no public
  access, no r2.dev URL) and an API token with object read and write on that bucket
  only. Then set the secrets `R2_PHOTOS_BUCKET`, `R2_PHOTOS_ACCESS_KEY_ID` and
  `R2_PHOTOS_SECRET_ACCESS_KEY`. Done when a scheduled run's log shows "archived" > 0,
  and `photo_archive usage` reports Śląskie bytes.
  **December 15:** the owner created `rendgen-storage` and extended the existing token
  to it, and the three secrets are set. A live test from the Pi archived 20 Śląskie
  covers in 6 s (71,586 bytes, about 3.6 KB each) and fetched one back with its hash
  verified. An unauthenticated S3 read is refused (HTTP 400).
  **Closed December 23:** scheduled runs archive photos in CI. Dolnośląskie run
  [49690565011](https://github.com/110kc3/rentgen-ofert/actions/runs/49690565011)
  and Małopolskie run
  [49796030575](https://github.com/110kc3/rentgen-ofert/actions/runs/49796030575)
  each archived 3,000 photos. Śląskie run
  [49698272583](https://github.com/110kc3/rentgen-ofert/actions/runs/49698272583)
  archived 2,998 and reported 18,462,684 bytes for the region.

- [x] **15 — More voivodeships (owner request December 15).** Małopolskie
  (Kraków) and Dolnośląskie (Wrocław) are enabled on the 72-hour rotation. The
  hourly tick picks a never-published region first, otherwise the most overdue,
  and records a per-region attempt cooldown. The link lookup no longer indexes
  disabled regions' leftover data (it had served Małopolskie's August data).
  Freshness reports "awaiting first publication" for a region without a data branch.
  **Verified:** both regions were first published on December 16, Dolnośląskie by run
  [49690565011](https://github.com/110kc3/rentgen-ofert/actions/runs/49690565011)
  and Małopolskie by run
  [49796030575](https://github.com/110kc3/rentgen-ofert/actions/runs/49796030575).
  On December 23 the live lookup manifest lists both, with 45,307 and 41,293 cards.
  Later problem: runs 51113902857 (Dolnośląskie) and 51180415617 (Małopolskie) of
  December 22 reached the 350-minute limit in the geocoding step. The repair is in the
  December 23 geocoder section below. Dolnośląskie published again on December 23. The
  Małopolskie data is still from December 19.

  Next cohort (eight regions): after seven healthy days of these four, and with
  item 12 done.

### Owner actions / blocked


### Unselected proposals (not accepted work)

- Śląskie run time grew from 84–91 min (October) to about 2 h 10 min; the
  Otodom cap lift explains only about 8 minutes of it.
- November 14 triage items 6 (B2/B3 history and delisting date; B3 changes
  behaviour that existing tests encode) and 9 (demo dataset, diagram, case
  study, features).

## Completed — 2026-12-23 bug-check repairs

The owner asked for all high and medium bugs of the December 23 bug check.

- [x] **b1 — Otodom towns and districts (cause not confirmed live).** Ads first seen
  since October 6 have no town. The parser now also reads the town, district and
  voivodeship from the ad's `reverseGeocoding`, which the older fixture already
  carried. Otodom refused the Pi (HTTP 403 on one request), so the current payload
  was not seen. Each scrape logs `otodom towns: N/M` and, for an ad without a town,
  the field names of its location without values.
- [x] **Town gate.** Rule: [README.md](README.md). The first publication only warns.
- [x] **b2 — Sales.** A deed dated before the first sighting is never the sale.
- [x] **b3 — Timelines.** One archived event per ad URL until the ad is live again.
- [x] **b4 — History size.** Schema 2 halves the Śląskie file (70.1 to 35.8 MB) with a
  proven lossless round trip, and the validator warns at 85 MB. Format, proof and
  rollback: [docs/HISTORY_FORMAT.md](docs/HISTORY_FORMAT.md).
- [x] **b6 — Relisted.** Same-size neighbours set only `also_listed`. In the Śląskie
  data of December 23, 4,889 of 7,625 relisted cards came from that rule.
- [x] **b8 — Geocoder.** Addresses that always fail no longer stop the others, a real
  outage still stops the run, and an answer without `results` is not cached.
- [ ] **Verify in CI:** the `otodom towns:` line of the first run on this code. If it is
  near 0, map the logged location fields in `scraper/otodom.py`. Active ads get their
  town back on that scrape. Ads that ended between October 6 and then stay without one.
- [x] **b5, b7 and b9 (low, selected later on December 23).** The geocoder no longer
  receives the word `ul.`, so these streets also use the points that are already cached.
  In the Śląskie cache of December 23, 3,861 of 3,895 streets with `ul` had no street
  point. The lookup compares prices only within one offer and the ads it replaced
  ([docs/LOOKUP.md](docs/LOOKUP.md)). A photo download that breaks in the middle counts
  as one failure and no longer stops the archive run.

## Completed — 2026-12-23 locked dependencies and queue status

- [x] **rentgen-ofert-3.** Workflows and the Pi install `scraper/requirements-lock.txt`.
  `tests/test_requirements_lock.py` checks it against the ranges for both Python versions.
  Open advisories: Pillow 13.0.0 has GHSA-rr9w-vmjp-9cg9 without a fixed version
  (`ImageMath` only, which this code does not use). On the Pi, soupsieve 2.10 has three
  advisories; the fix needs Python 3.11.5. The workflows use the repaired 4.1.6.
- [x] **rentgen-ofert-4.** The build command in AGENTS.md works, and items 14 and 15 are
  closed with their runs.

## Completed — 2026-12-23 fast photo deduplication

- [x] **rentgen-ofert-2.** The photo step used about 2 of 4.2 hours of a Małopolskie run.
  It now uses an exact index. On rebuilt published data the output is byte-identical for
  Małopolskie and Dolnośląskie, and the step takes about 4 s on the Pi. Method, proof and
  limits: [docs/DEDUPE.md](docs/DEDUPE.md).
- [ ] **Verify in CI:** `runtime.phases.dedupe` in `meta.json` of the first Małopolskie
  publication on this code. The runs that were queued before this push use the old code.

## Completed — 2026-12-23 geocoder outage no longer blocks publication

- [x] **Bounded geocoding (review finding rentgen-ofert-1).** Since December 21 the
  UUG lookups from GitHub runners have failed. Each one used the portal session's
  full retry ladder and did not count towards the 500-lookup cap. Dolnośląskie
  ([51113902857](https://github.com/110kc3/rentgen-ofert/actions/runs/51113902857))
  and Małopolskie
  ([51180415617](https://github.com/110kc3/rentgen-ofert/actions/runs/51180415617))
  were cancelled at 350 minutes, before publication. Geocoding now uses
  `net.probe_session()`, counts failed attempts, stops after five consecutive
  failures or 10 minutes, and logs the last error. Limits: [README.md](README.md).
- The service answered two requests from the Pi on December 23 (HTTP 200, including
  a street that was still uncached). No request code changed between the last good
  run (December 20) and the first failing one. The runner-side error is not known,
  because the old code did not log it.
- Verification pending in CI: read the `geo:` lines of the next Śląskie run for the
  UUG error, then confirm that Dolnośląskie and Małopolskie publish.
- Małopolskie deduplication was repaired later the same day; see below.

## Completed — 2026-12-13 portal-link lookup

Completed slice: the owner selected all four proposals for looking up an ad
someone has already found on a portal ("do 1 2 3 4"). All four are implemented;
the full offline suite passes locally (`.venv/bin/pytest -q`). Format, limits and
verification: [docs/LOOKUP.md](docs/LOOKUP.md).

- [x] **1 — Lookup by link.** `sprawdz.html?u=<ad URL>` shows status, first seen,
  first/current/highest price, price changes, relistings and portals, plus a button
  to the card. A miss is explicit about why: covered regions with their data dates,
  newer than the last update, partial Otodom/OLX coverage, sale houses/flats only.
  `scripts/build_lookup.py` (run in `deploy.yml` after the overlay) writes
  `site/lookup/` by portal ad ID, including other portals' offers and old timeline
  URLs. Region pages accept `?o=<card URL>` / `?a=<detail_key>` and show that
  single card with its history open.
- [x] **2 — Android share target.** `manifest.webmanifest` declares the web app
  (192/512 icons from `scripts/render_icons.py`) and a GET `share_target`; the page
  takes the first link from `url`, `text` or `title`.
- [x] **3 — Bookmarklet** on `sprawdz.html`.
- [x] **4 — Browser extension** `extension/` 0.1.0 (Manifest V3): a panel on ad
  pages for the five portals, the toolbar button opens the lookup, and in-page
  navigation is handled. `python -m scripts.package_extension` verifies and zips it.
  It was checked unpacked in Chromium against a local index (found, missing,
  results page, in-page navigation).

Verified December 14: deploy
[49168608188](https://github.com/110kc3/rentgen-ofert/actions/runs/49168608188)
succeeded, and production `lookup/manifest.json` serves 158,999 ad IDs (1,024
shards) for Śląskie, Opolskie and Małopolskie.

Earlier on December 13 the owner selected verifying the December 1 commit and
investigating the nieruchomosci-online archive rate limiting. Neither needed
a code change.

- [x] **`add721a` verified in production.** Every `Update listings`,
  `Deploy site` and `Publication freshness` run from December 9 to 13 passed on
  it. Śląskie scrape
  [49030760937](https://github.com/110kc3/rentgen-ofert/actions/runs/49030760937)
  (December 12, 2 h 09 min, 37,003 properties) walked the Otodom flat search
  to page 252 of 252 with 315/315 requests and no refusal, so `our page cap` no
  longer appears. No **Source decline warning** was raised. Deploy
  [49043184302](https://github.com/110kc3/rentgen-ofert/actions/runs/49043184302)
  and Opolskie scrape
  [49058849022](https://github.com/110kc3/rentgen-ofert/actions/runs/49058849022)
  ran on the `@v7` actions; freshness run
  [49068789527](https://github.com/110kc3/rentgen-ofert/actions/runs/49068789527)
  passed.
- [x] **nieruchomosci-online archive rate limiting: working as designed.**
  The repeated "52 partitions pending" was two separate cycles that happened
  to show the same number, not a stalled one. The bounded archive
  (`_bounded_archive`, 15-minute budget, `probe_session`, stops at the first
  HTTP 429) checkpoints into `cache/nol_archive_<region>.json` and resumes
  next run. Śląskie runs from November 29 to December 2 drained 50 → 44 → 33 →
  31 → 0 pending, completing on December 2 (49,486 records). The 7-day cadence
  started a new cycle on December 9: 110 → 57 → 54 → 54 → 52, at about
  6,000–9,000 new records a run despite 429s (the 36-second December 11 run
  made almost none). Opolskie completed its cycle on December 13
  (53 → 49 → 0, 7,787 records). A cycle takes 4–6 Śląskie runs, inside its
  7-day interval. Pending archive work does not mark the region partial.
- **Finding: why Śląskie health is "partial".** `meta.json` coverage marks
  only OLX flat (`partition_total_shortfall`, 1 of 5,479 ads matches no price
  band) and Otodom flat (`incomplete_searches`, `coverage_shortfall`) as
  partial. Otodom flat walked all 252 pages but served only 12,918 unique ads
  of 18,112 stated (71.3%): pages yield about 50 new ads of 72, so the unbanded
  pagination repeats ads. Not acted on; see the proposals below.


## Completed — 2026-12-01 health-check items 3–6

Last completed slice: the owner selected health-check proposals 3, 4, 5 and 6.
Items 4–6 are implemented; item 3 needed no code change. 573 offline tests pass
locally both with and without `GITHUB_EVENT_NAME=schedule`.

- [x] **3 — Morizon coverage: no change needed.** The 63.5% (8,271 of 13,033)
  figure came only from the November 25–26 runs. Every Śląskie run since
  November 26 18:46 reports Morizon at 99.7–100% (13,026–13,268 unique, about
  584 pages), e.g. [46201797914](https://github.com/110kc3/rentgen-ofert/actions/runs/46201797914)
  and [46488232521](https://github.com/110kc3/rentgen-ofert/actions/runs/46488232521).
  A local walk of the 300k–400k flat band on December 1 returned all 1,850 unique
  ads across 53 pages. Band pages showing `+0` in CI are ads already collected by
  the unbanded search, not missing pages. Gratka and Morizon now report identical
  counts, pages and stated totals; worth watching, not acted on.
- [x] **4 — Source decline warning.** `scripts/validate_data.py` records
  `continuity.declines` for any source or source/type with at least 100 previous
  current offers that keeps less than 80% but stays above the 50% refusal floor.
  Each decline is a `::warning::` annotation and a **Source decline warning** line
  in the run summary; publication is not blocked.
- [x] **5 — Otodom page cap.** `scraper.main.page_cap` gives Otodom its own cap,
  `RENTGEN_OTODOM_MAX_PAGES` (default 300; an explicit `RENTGEN_MAX_PAGES` still
  limits it for quick local runs). CI sets neither, so the Śląskie flat search
  (about 252 pages, still 40–60 new ads per page at pages 180–199, no refusals in
  263 requests) is expected to finish instead of stopping at 200.
- [x] **6 — Node 24 actions.** All workflows use `checkout@v7`,
  `setup-python@v7` and `upload-artifact@v7`; `deploy.yml` also moves to
  `configure-pages@v6`, `deploy-pages@v5` and `upload-pages-artifact@v5` (the
  Node 20 versions were v5/v4/v3). `include-hidden-files: true` keeps
  `site/.nojekyll` in the Pages artifact, matching the v3 contents.

Verified on December 13; see the current section.

## Completed — 2026-11-29 health-check items 1 and 2

Completed slice: the owner selected items 1 and 2 from the November 29 health
check. Both are done; 563 offline tests pass locally both with and without
`GITHUB_EVENT_NAME=schedule`. Commit `db6c3d7`; Śląskie then published twice on
the new code (`89fb90b`, November 30). Run
[46325500683](https://github.com/110kc3/rentgen-ofert/actions/runs/46325500683)
was correctly refused by continuity (OLX house 271 -> 107); the next run published.

- [x] **1 — Post-freeze automatic publication verified** (triage item 2 from
  November 14). Scheduled runs published both regions again without manual
  dispatch and with `ALLOW_SOURCE_REGRESSION: false`; scrape, strict continuity
  validation and push steps ran rather than being skipped.
  - Śląskie `data-slaskie` `25c17df`, 2026-11-29 01:55 UTC:
    [scrape 46201797914](https://github.com/110kc3/rentgen-ofert/actions/runs/46201797914),
    [deploy 46213396102](https://github.com/110kc3/rentgen-ofert/actions/runs/46213396102).
  - Opolskie `data-opolskie` `41d5e66`, 2026-11-27 01:12 UTC:
    [scrape 45917561033](https://github.com/110kc3/rentgen-ofert/actions/runs/45917561033),
    [deploy 45921232288](https://github.com/110kc3/rentgen-ofert/actions/runs/45921232288).
  - `Publication freshness` has passed every run since November 24, latest
    [46240194362](https://github.com/110kc3/rentgen-ofert/actions/runs/46240194362);
    `scripts/check_freshness.py` reports both regions fresh.
- [x] **2 — Cross-type development duplicate crash fixed.** Scheduled Śląskie
  scrapes [45659695286](https://github.com/110kc3/rentgen-ofert/actions/runs/45659695286)
  and [45737436254](https://github.com/110kc3/rentgen-ofert/actions/runs/45737436254)
  failed after about two hours at `require_unique_urls`: the mixed development
  `morizon.pl/inwestycja/nowe-piekary-12510#premisesTable` was served by both the
  house and the flat search, and each type kept its own seen-URL set. Morizon and
  Gratka (same frontend, also serving `#premisesTable` development cards) now share
  one seen set across types, so a development URL is kept once, under the first
  type that serves it. `tests/test_cross_type_duplicates.py` reproduces both cases.

## Completed — 2026-11-18 triage repair

Completed slice: the owner selected triage items 1, 3, 4, 5, 7 and 8 from the
[November 14 triage](docs/audits/2026-11-14-triage.md). All six are implemented;
561 offline tests pass locally both with and without `GITHUB_EVENT_NAME=schedule`.

- [x] **1 — Test gate unblocked.** `test_schedule_region_cli_imports_cleanly` now
  runs the CLI with every `GITHUB_*` variable removed, so it no longer depends on
  the Actions environment that froze publication from November 4.
- [x] **3 — Staleness alarm.** `scripts/check_freshness.py` and the
  `Publication freshness` workflow (every six hours, read-only) fail when an
  enabled region's `meta.updated` is older than its cadence allows (twice daily
  36 h, daily 48 h, every 72 h 120 h, weekly 9 days) or is unreadable. Run
  locally against production on November 18 it reported both regions stale
  (Śląskie 340 h, Opolskie 348 h) and exited 1.
- [x] **4 — Review section reconciled** below: fixed findings are checked with
  their commit; the rest stay unselected proposals.
- [x] **5 — Fake price-drop badge (B1).** `link_same_size` no longer copies a
  same-size neighbour's price into `prev_price`; only the card's own history sets it.
- [x] **7 — Deploy test gate (B7).** `deploy.yml` runs the offline pytest suite and
  `node --check` on every `site/*.js`, `scripts/*.mjs` and `tests/*.cjs` before
  uploading the Pages artifact.
- [x] **8 — Malformed `overrides.json` (B5).** `overrides.load` raises
  `OverridesError` on invalid JSON, a non-object document or a non-object entry;
  a missing file is still empty. `pin()` therefore refuses to overwrite an
  unreadable file, and the offline gate loads the repository copy.

### Production status — 2026-11-18

Data was last published November 4 (`data-slaskie` `7f48b4d`, `data-opolskie`
`8e448df`); `Update listings` still failed at the offline gate on November 18 before
this push. Because this push changes `scraper/` and `tests/`, `update.yml` starts a
code-update scrape of the default region (Śląskie) on push; that is the existing
push trigger, not a manual dispatch. Its continuity check compares against a
fourteen-day-old baseline and may refuse publication. Whether to override is an
owner decision; nothing was overridden.

### History / deferred

## October 22 selected acceptance checks and storage plan

The owner selected fresh two-region RCN acceptance, the stability observation,
and **planning only** for expansion/storage, with push authorized. Infrastructure,
provider/account selection, a new region and manual workflow dispatch remain
outside this batch. The [cohort checkpoint](docs/audits/2026-10-22-cohort-checkpoint.md)
records the current evidence and the next verification procedure; the
[storage plan](docs/STORAGE.md#production-storage-and-expansion-plan--october-22)
defines item 3's deliverable and future acceptance criteria.

Latest Śląskie ref `e351e4e`, published October 22 13:00:42 UTC: 30,970 current
cards, 4,137 archives, 110 sale claims and 3,906 matched histories. Scheduled
scrape `39770778678` and deploy `39783221230` passed; 535 CI tests, all 268 live
JSON files across both regions and nine focused Śląskie Chromium checks pass.
Strict continuity against the previous publication passes without override.
Runtime is 91.3 minutes and critical photo deferrals/backlog remain zero.

Neither remaining acceptance gate is complete. Śląskie still uses its healthy
October 16 RCN cache; the seven-day refresh boundary is October 23. Opolskie
still publishes degraded September 28 RCN, with automatic eligibility October
23 01:36:15 UTC plus schedule/lock delays. Both retained archive checkpoints are
complete, but new maintenance cycles have **100 / 52 pending partitions** after
HTTP 429. Retaining the old checkpoint does not accept those unfinished cycles.
The repaired two-region stability clock remains unstarted, with zero accepted
cycles. Verify the next automatic publications rather than dispatching a run.

Documentation push `bdccad5` verified on main; scheduled scrapes and site deployments continue automatically. No runtime or production configuration changes are included.

## October 22 scheduled source recovery — verified

Pulled `main` with `--ff-only`; already at `385ea9a`. The next accepted task is
complete: [automatic Śląskie scrape 39678803197](https://github.com/110kc3/rentgen-ofert/actions/runs/39678803197)
passed 535 tests, strict source/type/RCN validation and regional staging with
`ALLOW_SOURCE_REGRESSION: false`; [deploy 39689522871](https://github.com/110kc3/rentgen-ofert/actions/runs/39689522871)
passed. This is a real publication, not a green hourly no-op.

New data ref `b0ce686`, published Oct 21 22:51:19 UTC: 31,000 cards, 4,091 archive
faces, 110 sale claims, 3,902 RCN matches; Gratka/Morizon recovered to 12,341 rows
each. Runtime 84.1 minutes, zero critical photo deferrals/backlog, persisted archive
checkpoint complete. All 134 public JSON files validate and nine live Chromium
checks pass. The two removed archive histories are preserved and active; one
carried the former sale claim, explaining the archive/sale-count changes.
See the [source-recovery audit](docs/audits/2026-10-22-source-recovery.md).

Śląskie still uses its healthy October 16 RCN cache. Opolskie remains on its
October 20 publication with degraded September 28 RCN and 52 archive checkpoints
pending. Next automatic eligibility is **October 23 01:36:15 UTC** plus schedule/
lock delays. Fresh two-region RCN acceptance and the stability observation remain
open; the clock has not started. No manual dispatch, override, new region or
hosting work was selected. Earlier dated sections retain their original evidence.

## Earlier October 21 selected address/source repairs

The owner selected both numbered audit findings. Implementation and live UI
verification are complete. The initial data refresh was correctly refused after
Gratka HTTP 503 responses; a healthy automatic replacement remains pending.

- [x] Repair manual address RCN lookup/copy clicks and verify success, re-render,
  clipboard fallback and accurate provider-failure handling in Chromium.
- [x] Investigate the 37-row collapse and reject abrupt source/type volume loss
  before publication, with an explicit logged override for intentional resets.

535 offline tests, 12 focused and 33 broad candidate Chromium checks pass. A real-provider candidate
check reaches UUG, ULDK and both WFS layers with HTTP 200, displays the parcel and
copies the command without opening a listing. The actual failed October 20
metadata is rejected at six source/type transitions; healthy publication drift
and the full frozen public dataset pass. Baselines of at least 100 offers must
retain at least half, independently per source/type. The conservative threshold
does not assert complete coverage or detect gradual long-term decline.
See the [repair audit](docs/audits/2026-10-21-controls-and-continuity.md).

Production follow-up: commit `3780e09` passed
[UI deploy 39627380687](https://github.com/110kc3/rentgen-ofert/actions/runs/39627380687),
and 33/33 live Chromium checks pass, including real GUGiK address lookup/copy.
All 268 public JSON files validate. Its
[scrape 39627380782](https://github.com/110kc3/rentgen-ofert/actions/runs/39627380782)
passed 535 tests but failed source continuity after Gratka returned zero offers.
Regional push and the dependent data deploy were skipped. Śląskie retains the
healthy 14:04 UTC publication (`8145ae2`, 30,876 cards / 4,093 archives / 111 sale
claims) and both regions' prior evidence is intact. This refused refresh cannot
count toward stability. The audit records complete production evidence.

Transport commit `eb7aeab` passed [scrape 39592569525](https://github.com/110kc3/rentgen-ofert/actions/runs/39592569525)
(524 tests and strict validation) and [Pages 39602509595](https://github.com/110kc3/rentgen-ofert/actions/runs/39602509595)
at the single recovery check. Production Opolskie fresh-RCN acceptance and the
seven-day/three-cycle observation remain open; next eligibility remains October
23 01:36:15 UTC plus scheduling delays. No manual dispatch or new region selected.

## Earlier October 21 recovery and feature audit

The owner selected Opolskie RCN transport recovery and a Śląskie feature audit.
Production logs show both GUGiK connections timed out before parsing, spending
26 minutes in the portal retry ladder. RCN now has its own session, 10-second
connect timeout, one adapter retry and up to three complete export-download
attempts. Interrupted streams restart bytes/hashes; invalid data and failed
second layers still preserve the previous atomic cache and retrieval date.

524 offline tests pass. A fresh local refresh of the actual Opolskie cache copy
validated 63,494 flat / 86,224 building deeds in 19.78 seconds. No cache was
uploaded. Commit `8733060` passed its 518-test scrape, strict validation and
Pages deployment. Its previously pending verification is resolved.

Both complete live public trees validate (134 JSON files each). Śląskie passes
32/33 live Chromium checks; manual address RCN check/copy controls are blocked
by event propagation. A transient 37-row Gratka/Morizon collapse also escaped
categorical continuity. These were unselected findings at that audit; both were
subsequently selected and repaired above. The
[earlier audit](docs/audits/2026-10-21-rcn-and-features.md) retains its original evidence.

Opolskie published October 20 01:36:15 UTC with degraded September 28 RCN and
a new archive cycle rate-limited at 52 pending checkpoints. Next automatic
eligibility is **October 23 01:36:15 UTC**, subject to scheduling/lock delays.
Śląskie remains healthy with 30,914 current cards, 4,092 archive cards and 111
sale claims; zero critical photo deferrals/backlog. The repaired two-region
stability clock has **not started**. This transport push requires its own
CI/Pages check; production Opolskie recovery remains pending.

Earlier dated sections below retain their original evidence; this section
supersedes their outstanding-status snapshots.

## Completed repair and selected stability/storage follow-up

The owner selected review items 1–3, then continued items 3 and 4: stability
verification and the measured P4 index/archive slice, with push authorized.
On October 19 the owner selected production acceptance and a local versioned-
storage/rollback prototype, with push authorized.
The owner then selected Opolskie recovery verification and the local deployment
dry-run, with push authorized. Retention/provider selection was not selected.
No additional region, concurrent matrix, new hosting infrastructure, automatic
KW acquisition, historical identity rewrite or manual workflow dispatch is selected.

1. **RCN ingestion repair:** support GML temporal deed dates and use GUGiK's
   official provincial GeoParquet exports when a complete WFS pull fails.
   Both export layers must pass schema, region, unique-ID, file completeness
   and existing snapshot-count checks before atomic replacement. Source URLs,
   file hashes, raw row counts and the WFS failure are retained in provenance.
   Nonpositive rounded prices and nonpositive flat areas are unusable deeds.
   Local verification passed: 476 tests, fresh validated snapshots for both
   regions and frozen-history replays reproducing the prior baseline before
   passing RCN continuity validation with the broader export evidence.
   See the [October 17 audit](docs/audits/2026-10-17-rcn-exports.md).
2. **Documentation reconciliation:** this compact queue replaces the historical
   diary as the current entrypoint. README, rollout status and KW verification
   now distinguish completed evidence from pending acceptance.
3. **Stability gate assessed, not accepted:** the last three automatic Opolskie
   cycles (October 10, 13 and 16) published successfully but all retained degraded
   RCN evidence. They cannot count as three healthy cycles or seven healthy days.
   Restart the observation only after the repaired code publishes a fresh,
   healthy snapshot in both regions. Time and successful CI alone are insufficient.

## Production acceptance — verified October 19

Storage commit `2c20374` passed [scrape 39019602305](https://github.com/110kc3/rentgen-ofert/actions/runs/39019602305)
and [deploy 39019602307](https://github.com/110kc3/rentgen-ofert/actions/runs/39019602307).
All gate/publication steps passed. The live regional copies pass every public
payload/source/RCN check, including schema-3 hashes and both detail namespaces.
Eleven live Chromium checks pass, including archive-detail 503/retry, correct
timelines, sold filtering, mobile layout and the real older Opolskie archive.
[The October 19 audit](docs/audits/2026-10-19-storage.md) records complete evidence.

Śląskie ref `d9613011be98fb8532c8d163ebfdb3a3b7a51771`, updated Oct 19
15:14:04 UTC: schema 3, 30,926 cards, 4,092 archive cards,
3,872 RCN matches and 111 archive sale claims. Healthy export-backed RCN retains
315,432 flat / 576,596 building deeds and the validated October 17 hashes.
Ordinary runtime is 82.3 minutes, with zero critical photo deferrals/backlog;
archive checkpoint remains complete (Oct 15 / 49,854 records).

Opolskie remains at `a50362a7f49edf54dc9bdadbef7c3c2eb4e55a0b`:
schema 2, 3,665 cards, degraded September 28 RCN and complete October 13 archives.
Its next eligibility is **October 19 22:15:19 UTC**, subject to the hourly tick,
queue and schedule delays. The repaired two-region stability clock has **not
started**. Do not dispatch a workflow to accelerate it. Małopolskie remains
disabled and recoverable at `cba13c7`.

## Local versioned storage/rollback — completed October 19

`scripts/versioned_storage.py` stages and validates complete public trees,
seals immutable version directories, then atomically switches an 89-byte
regional pointer. File hashes/lengths cover metadata/statistics as well as the
payload. Interrupted/invalid uploads retain the prior pointer; rollback verifies
the complete target and retains newer versions for open tabs. The local server
rehearses CORS and mutable/immutable cache policy.

Optional per-region pointer URLs reach both listing/statistics readers. Each
page pins all requests to one version; absent configuration retains legacy Pages
behavior. No production region is configured for external storage. The generator
still includes local payloads in its normal Pages workflow; the separately
selected artifact dry-run below omits external payloads without uploading them.
[The storage guide](docs/STORAGE.md) records commands, contract, capacity and limits.

Verification: **504 offline tests**, **12 Chromium prototype checks**, and
successful local publication of both full live payloads (134 / 70 files).
The prior compact-index/lazy-archive slice is production-accepted; its frozen
byte and browser measurements remain in [docs/PAYLOAD.md](docs/PAYLOAD.md).
Nationwide hosting capacity, remote atomic publication and rollout acceptance
remain open. There are no owner-only blockers for the completed local slice.

Prototype/reader commit `f195e9b` passed [scrape 39252423912](https://github.com/110kc3/rentgen-ofert/actions/runs/39252423912)
(504 tests, strict pipeline/source/RCN validation and 140-path regional staging)
and [deployment 39263676649](https://github.com/110kc3/rentgen-ofert/actions/runs/39263676649).
All three shipped reader scripts match the source; 13 live Chromium checks pass,
including both statistics pages. The sale-archive drop from 112 to 111 is traced
to one preserved history returning to the active market under another portal URL;
it is not a count of new transactions. See the audit's production follow-up.

## Deployment artifact dry-run — completed locally October 19

`scripts/deployment_dry_run.py` builds a new isolated `site/` artifact and size
report from frozen Pages inputs plus verified local storage mirrors. Catalog
metadata, raw-data discovery and both readers pin the same immutable version.
External payloads never enter the candidate Pages artifact; legacy siblings stay
on Pages. Missing/corrupt versions or invalid local siblings abort the whole
candidate. Existing artifacts, source data and object pointers are unchanged.

Verification: **518 offline tests**, **12 complete-artifact Chromium checks**,
and **12 pointer-only prototype Chromium checks**. Frozen full-data rehearsal:
126.42 MB for both datasets on Pages versus 9.67 MB with Śląskie external and
Opolskie local. The [storage guide](docs/STORAGE.md) and
[dry-run audit](docs/audits/2026-10-19-deployment.md) record commands, source
versions, exact measurements and limitations. The normal deployment workflow
does not invoke this dry-run; no remote host/provider was configured.

**Historical selected item 1 check:** at Oct 19 20:15:17 UTC Opolskie still
serves its Oct 16 publication and degraded Sep 28 RCN, before its next eligibility
at 22:15:19 UTC. The repaired two-region observation has not started. Continue
after the scheduled publication; do not accelerate it with a dispatch or wait
for the seven-day/three-cycle gate in this session.

## Next accepted checks — after this push

- [x] Verify repair commit `6fbb266` and healthy Silesian RCN production recovery.
- [x] Verify compact storage commit `2c20374`, complete live payloads, archive retry
  and the older regional format; reconcile production documentation.
- [x] Rehearse local immutable publication/rollback and mixed storage backends.
- [x] Verify prototype/reader commit `f195e9b`: scrape/deploy, strict pipeline
  validation and default Pages listing/statistics readers all pass.
- [x] Verify handoff commit `6a5894d`: [scrape 39279297132](https://github.com/110kc3/rentgen-ofert/actions/runs/39279297132)
  and [deploy 39282872502](https://github.com/110kc3/rentgen-ofert/actions/runs/39282872502)
  passed at the one recorded status check.
- [x] Build and verify a local artifact/catalog dry-run; see the completed slice above.
- [x] Verify RCN transport commit `eb7aeab`: scrape/strict validation and Pages pass.
- [x] Check address/continuity commit `3780e09` once: UI deployed, 535 CI tests
  pass, live controls/readers/payloads pass; source guard correctly refuses a
  Gratka outage and preserves the previous publication. See the audit.
- [x] Confirm a healthy automatic Śląskie publication after Gratka HTTP 503
  recovery: scrape 39678803197/deploy 39689522871 passed; full live payload,
  continuity without override and archive reconciliation verified October 22.
- [x] Standardize pytest configuration (`pytest.ini` with `pythonpath = .` and `testpaths = tests`), ensuring direct CLI invocations pass all 535 unit and integration tests cleanly without manual PYTHONPATH overrides.
- [x] Ensure direct execution compatibility for all standalone scripts (`scripts/validate_data.py`, `scripts/versioned_storage.py`, `scripts/deployment_dry_run.py`, `scripts/schedule_region.py`, `scripts/region_storage.py`, `scripts/scout_regions.py`) by resolving root `sys.path` on invocation; verified CLI options and all 538 tests pass.
- [ ] Confirm both regions publish fresh healthy RCN snapshots under the repair.
  Reconcile changed matches, benchmarks and derived sale claims against broader
  export evidence. A rise in source records is not a sales-growth claim.
  Preserve the last good cache if either layer fails validation.
- [ ] From the first healthy repaired two-region baseline, record at least seven
  healthy days and three successful automatic Opolskie cycles. Require source
  continuity, no critical photo deferrals/backlog, persisted archive completion,
  normal no-op behavior, regional isolation, and ordinary plus fresh-RCN runs
  ≤180 minutes (preferred ≤150). The known unresolved two-ad Opolskie group
  must stay separate. Investigate failures/missed cycles and restart after recovery.

Expansion/storage planning is selected and recorded in the storage guide.
Expansion implementation, provider selection, remote migration and the remaining
P4 hosting work require separate selection. Local rollback checks do not accept nationwide
capacity or the seven-day cohort. [POLAND_ROLLOUT.md](POLAND_ROLLOUT.md) owns those gates.

Both address/continuity push verification and healthy Śląskie source recovery
are recorded; do not repeatedly poll those terminal runs. The next TODO is the
fresh healthy two-region RCN check, led by Opolskie's next eligible October 23
publication. Leave guards active and preserve prior data on failure; no manual
dispatch selected. This documentation-only handoff matches neither push workflow.
Two-region fresh-RCN acceptance and the stability cohort remain open. The newest
checkpoint above supersedes earlier same-day publication/maintenance counts.

## Review findings and proposals — 2026-11-14 (not accepted work)

Reconciled 2026-11-18. `8d66a01` (November 14) fixed B4 and the README part of
B6. The owner then selected triage items 1, 3, 4, 5, 7 and 8, which fixed B1, B5 and
B7 on November 18. Checked items below are done; every unchecked item is still an
unselected proposal. The [November 14 triage](docs/audits/2026-11-14-triage.md)
keeps the original prioritisation.

These are unselected review proposals. They do not change, reorder or extend the
accepted queue above; nothing here is authorized implementation until the owner
selects it.

Reviewed 2026-11-14 by Claude Code against commit `9fc89c5`. Read-only review:
nothing was fixed and no file other than this one was changed. Run in a scratch
`git archive` copy with the repo's `.venv` (Python 3.11.2):
`python -m pytest -q -p no:cacheprovider` → exit 0, **538 passed** in 41.5 s;
`node --check` on every `site/*.js`, `scripts/*.mjs` and `tests/*.cjs` → all pass;
`python3 -m site.build` (the AGENTS.md build command) → exit 1. Synthetic
reproduction scripts exercised `history`, `normalize`, `overrides`, `delist` and
`discountOf` from `site/app.js` offline. Not checked: no scraper, portal, RCN,
ULDK/UUG or geoportal request was made; no live payload, browser check, CI run or
`data-<region>` branch was inspected; `scripts/update-summary.mjs` and the
per-portal n-online/Morizon parsers were only skimmed.

Comment-removal commit `9fc89c5`: no functional collateral damage found. No
`# type: ignore`, `noqa`, `pragma`, `fmt`, shebang or encoding line was removed;
CSS colours, URLs, regexes, docstrings and test assertions are intact (only
trailing assertion comments went). Losses are documentary: the county-list
source URL in `scraper/identity.py`, the regeneration command in
`scripts/og-card.html`, the rationale for `[hidden] { display:none !important }`
in `site/styles.css`, and the README's coverage caveats (see B6).

### Bugs

- [x] **B1 (Medium) — same-size neighbours produce a fake price-drop badge and
  pollute the "discount" sort.** `scraper/normalize.py:507-509` sets
  `prev_price = min(others' prices)` for every member of a 2–3-listing same
  area/rooms/locality group, even when the other listing is *more* expensive;
  `site/app.js:779-786` (`discountOf`) then treats `prev_price` as an earlier
  price of this card. Scenario: two 51.2 m² 2-room flats in one town at
  300 000 and 420 000 zł → the cheaper card shows "▼ −29% (−120 000 zł)" and
  ranks at the top of the discount sort, although its price never changed.
  REPRODUCED (synthetic `link_same_size` + `discountOf`: pct 28.6).
  Acceptance: a card's discount uses only its own observed earlier prices;
  `also_listed` prices never become `prev_price`; a regression test covers the pair.
  FIXED 2026-11-18: `link_same_size` no longer sets `prev_price`; regression tests in `tests/test_normalize.py`.
- [ ] **B2 (Medium) — price history mixes portals, so a one-day source gap
  reads as a price change.** `scraper/history.py:260-272` builds
  `price_history` from the minimum price across *all* offer URLs per date.
  Scenario: Otodom 500 000 + Gratka 520 000 on day 1, Otodom missed on day 2
  (partial Otodom coverage is a known state), both back on day 3 → published
  trail `500 000 → 520 000 → 500 000`, shown on the card as a price history.
  REPRODUCED (synthetic `history.update`, one record, three days).
  Acceptance: a missing offer on a date does not create a trail point; the
  trail changes only when an observed URL's own price changes.
- [ ] **B3 (Medium) — an archived-ad observation dates the delisting on the
  harvest day, not the last live day, which shifts the RCN "sold" window.**
  `scraper/history.py:316-320` sets `delisted = today`, while
  `scraper/delist.py:142` uses the last live date. Scenario: last live
  observation 2026-08-10, n-online archive harvest matches it on 2026-11-14 →
  `delisted` 2026-11-14; the sold window (`rcn.py` −60/+400 days) starts
  2026-09-15, so a deed dated 2026-08-20 is never attached, and the archive card
  shows a delisting date three months late. REPRODUCED (synthetic; the URL-sweep
  path on the same record yields 2026-08-10). Existing tests
  (`tests/test_history.py:121`, `tests/test_bugfixes.py:30`) encode the current
  date, so this needs an owner decision. Acceptance: both lifecycle paths
  produce the same `delisted` date for the same evidence, with tests updated.
- [x] **B4 (Medium) — the README "dry-run" command runs a full live scrape.**
  `README.md:21` documents `python3 -m scraper.main --region slaskie --dry-run`,
  but `scraper/main.py:78`/`357` never reads `argv`; region comes only from
  `RENTGEN_REGION`. Scenario: a reader follows Quick Start and starts a
  multi-hour crawl of all five portals plus RCN from their own IP, outside the
  `rentgen-scrape` concurrency lock, writing `site/data/` and `cache/`.
  CODE-READING ONLY (not executed, as it would contact portals).
  Acceptance: either the flags exist and `--dry-run` makes no network request,
  or the README stops advertising them.
  FIXED 2026-11-14 in `8d66a01`: the README documents the real env-driven run.
- [x] **B5 (Medium) — a malformed `overrides.json` silently drops every pin,
  and `pin()` then overwrites the file.** `scraper/overrides.py:32-38` returns
  `{}` on any exception; `pin()` (`:45-52`) saves the result. Scenario: a hand
  edit leaves a trailing comma → CI (which `update.yml` triggers on
  `overrides.json` pushes) runs without any manual address, and the next
  `rcncheck --pin` rewrites the file with only the new entry. REPRODUCED
  (synthetic: two pins plus a trailing comma → file contains one entry after
  `pin()`). Acceptance: invalid JSON fails loudly in `load()` and in the offline
  test gate; `pin()` refuses to save over an unreadable file.
  FIXED 2026-11-18: strict `overrides.load`, `pin()` refuses to save over an unreadable file; tests in `tests/test_history.py`.
- [ ] **B6 (Low) — README and AGENTS.md claim more than the code does.**
  `AGENTS.md:18` gives `python3 -m site.build` as the build command (no such
  module; exit 1, reproduced) and `AGENTS.md:16` says Python 3.11 while CI uses
  3.12. `README.md:5` lists OLX as an aggregated source, but OLX has been
  blocked at zero in every recent audit (e.g. `docs/audits/2026-10-22-cohort-checkpoint.md:48`);
  `9fc89c5` removed the "coverage remains partial; OLX blocked" caveat.
  `README.md:18` serves `site/` locally, which has no `site/data/` on `main`,
  so the page shows no listings. REPRODUCED (build command) / CODE-READING
  (others). Acceptance: AGENTS/README commands run as written and the README
  states current source coverage and RCN matching limits.
  PARTLY FIXED in `8d66a01`: README coverage caveat restored. Still open:
  `AGENTS.md` build command and Python version, README local-serve data.
- [x] **B7 (Low) — site-only pushes deploy with no test gate.**
  `.github/workflows/deploy.yml` (push on `site/**`, `scripts/update-summary.mjs`,
  `scripts/templates/**`) runs catalog validation and rendering but no pytest or
  Node tests; the JS/browser-loading tests only run inside `update.yml`, whose
  push paths exclude `site/**` (other than `regions.json`). Scenario: a broken
  `site/app.js` edit (as `9fc89c5` touched 112 lines of it) is published to
  Pages without any check. CODE-READING ONLY. Acceptance: deploy runs at least
  the offline Python+Node suite (no portal traffic) before `upload-pages-artifact`.
  FIXED 2026-11-18: `deploy.yml` runs pytest and `node --check` before upload; contract test in `tests/test_update_workflow.py`.
- [ ] **B8 (Low) — the delist sweep probes only one URL of a multi-portal
  property.** `scraper/delist.py:118-119` takes the last observation URL.
  Scenario: a property merged from Otodom and n-online drops out of both scrapes
  (Otodom coverage is partial); the n-online ad expired but the Otodom ad is
  live → record marked delisted, appears in the archive as withdrawn and becomes
  eligible for a "sold" deed claim. It self-heals only if a later scrape sees a
  URL again. CODE-READING ONLY. Acceptance: a record is delisted only when every
  known non-archived URL is confirmed gone (or the remaining ones are unknown
  and documented as such).

### Next development tasks

- [ ] **T1 — Frozen synthetic demo dataset (still missing).** Why: the site
  cannot be shown or tested without live portals and the `data-<region>`
  branches; B6's local-serve instruction shows an empty page. Generate a small
  synthetic region (fake addresses/URLs, all lifecycle states, one RCN match per
  confidence level) through `payload.build`, validate it with
  `scripts/validate_data.py`, and serve it with one command. Effort: M (1–2 days).
  Acceptance: `README` Quick Start renders listings, archive, map and stats
  offline; the dataset passes the validator in CI.
- [ ] **T2 — Data-lifecycle diagram (still missing).** Why: the identity →
  history → delist/archive → RCN → payload → orphan branch → overlay → Pages
  chain spans ~10 modules and three workflows; B2/B3/B8 all sit at its seams.
  One diagram (Mermaid in `docs/`) with each state transition and its evidence.
  Effort: S. Acceptance: every `delisted`/`archived`/`sold` transition in code
  maps to one arrow, linked from README.
- [ ] **T3 — Reliability case study (still missing).** Why: the audits hold
  strong evidence (source-volume guard refusing a Gratka outage, RCN export
  fallback, capped retries, atomic regional storage) but it is spread over 11
  dated files and the trimmed README no longer tells it. One page with failure
  mode → guard → evidence run link. Effort: S. Acceptance: each guard cites the
  run or audit that proved it.
- [ ] **T4 — Deploy test gate and fixture freshness check.** Covers B7 and adds
  a check that each portal fixture still exercises its parser's current
  required fields. Effort: S. Acceptance: deploy fails on a broken `app.js` in a
  test branch; no network access in the gate.
  The deploy gate part shipped with B7 on 2026-11-18; the fixture freshness
  check is still open.
- [ ] **T5 — Lifecycle property tests.** Why: B1–B3 passed 538 tests because
  tests assert single steps. Add multi-day scenario tests (source gap, archive
  after long absence, relist, multi-portal delisting) over `history`, `delist`,
  `rcn.match` and `link_same_size`. Effort: M. Acceptance: each scenario asserts
  the published card fields (`price_history`, `prev_price`, `delisted`, `sales`).
- [ ] **T6 — Restore lost provenance as Markdown.** The county-list source,
  og-card regeneration command and `[hidden]` rationale removed in `9fc89c5`
  belong in `docs/`, per the no-comments rule. Effort: XS. Acceptance: each has
  a documented home.

### Feature ideas

Deferred by `POLAND_ROLLOUT.md` (auctions, rentals/yield, new portals, agency
statistics, alerts, card sparklines) are deliberately excluded. All ideas are
static/self-service and add no portal traffic.

- [ ] **F1 — Property permalink.** Problem: a buyer cannot send one property's
  timeline and RCN comparison to a partner; filters are shareable, single cards
  are not. A `#p=<detail key>` link opens that card (current or archive).
  Effort: S. Worked if: links survive a data refresh for current cards and
  resolve to the archive card after delisting.
- [ ] **F2 — Printable negotiation sheet.** Problem: the RCN gap and price
  history are useful at a viewing, offline. A print stylesheet/"Drukuj" view for
  one card: price trail, deeds nearby, confidence, sources, dates. Effort: S.
  Worked if: one A4 page in Chromium print preview with all evidence and source
  links.
- [ ] **F3 — "Why this match" on RCN claims.** Problem: confidence labels
  (`wysoka`/`średnia`) do not say whether the match came from street+number,
  parcel, or a unique decimal area, and the matcher's limits are now absent
  from the README. Publish the match basis from `rcn._score` and show it beside
  the confidence. Effort: S–M. Worked if: every sale claim shows its basis and
  the validator rejects claims without one.
- [ ] **F4 — CSV export of the filtered view.** Problem: analysts and buyers
  copy cards by hand. Client-side CSV of visible rows (price, m², zł/m², town,
  RCN gap, first seen, URL). Effort: S. Worked if: the export matches the grid
  count and opens correctly in a spreadsheet with Polish characters.
- [ ] **F5 — Time-on-market filter.** Problem: long-listed properties signal
  negotiation room; `first_seen` is already on every card but not filterable.
  (Related to an unselected historical sort idea in `docs/HISTORY.md`.) Effort:
  XS. Worked if: a "na rynku > N dni" filter matches a manual count on the
  frozen demo dataset (T1).
- [ ] **F6 — Compare up to four properties.** Problem: buyers shortlist across
  portals. A tab-local comparison table (price, m², zł/m², RCN gap, price trail,
  days on market) kept in `localStorage`. Effort: M. Worked if: comparison
  survives reload and uses only already-published fields.

### Unverified suspicions

- `normalize.to_float` concatenates every digit and dot it finds: `"120 m2"` →
  1202, `"ok. 50"` → 0.5, `"1,5 mln"` → 1.5. Function behaviour is reproduced;
  whether Gratka/Morizon card text ever contains such strings was not checked
  (fixtures show `"273 m²"`, `"7 pokoi"`).
- `delist._GONE_MARKERS` searches the whole page body; a live portal page that
  embeds "oferta nieaktualna" in i18n bundles or related-ad widgets would be
  marked gone. Not checked against real pages.
- `scout.yml` pins `actions/checkout@v7`, `setup-python@v7`,
  `upload-artifact@v7` while the other workflows use v4/v5; manual-only, not
  verified to resolve.
- Gratka `_walk` records `kept_keys` identical to `served_keys`, so its coverage
  "kept" figure cannot show filtering losses (cosmetic unless relied on).
- Dates are UTC (`dt.date.today()` on runners); the hourly Opolskie check can
  record a Polish-calendar day early/late around midnight. Impact not measured.

### Already recorded elsewhere (still open)

- Fresh healthy two-region RCN acceptance and the seven-day / three-cycle
  stability cohort (queue above; `docs/audits/2026-10-22-cohort-checkpoint.md`).
- OLX blocked on GitHub-hosted runners; Otodom/Morizon coverage partial
  (audits 2026-10-21/22).
- Source-continuity guard does not detect gradual decline (October 21 repair
  section above).
- Storage/provider selection and expansion beyond two regions are owner-gated
  (`POLAND_ROLLOUT.md`, `docs/STORAGE.md`).
- Archive entries have no map coordinates (known gap in `docs/HISTORY.md`).
