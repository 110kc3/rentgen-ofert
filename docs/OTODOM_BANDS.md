# Otodom flat coverage: band probe

The question (TODO item 7): the unbanded Otodom Śląskie flat search walks all
about 252 pages but keeps only about 12,900 unique ads of about 18,100 stated
(71%); each 72-ad page yields about 50 new ads. Would price bands
(`RENTGEN_OTODOM_BANDS=1`) recover the rest, or does another change (sort order)
explain the repeats?

Bands were disabled by default in August 2026 after repeated HTTP 405 refusals
made them a production regression ([POLAND_ROLLOUT.md](../POLAND_ROLLOUT.md)
P0.2). Since December 14 the owner's Pi gets HTTP 403 from Otodom's CDN on the
first request, so the measurement runs on GitHub runners.

## Probe

`python -m scripts.probe_otodom_bands`, run by the manual **Otodom band probe**
workflow (read-only, `contents: read`, shares the `rentgen-scrape` lock, 2 s
between requests, stops at the first refusal, uploads a JSON artifact):

1. **Totals:** page 1 of the unbanded search and of each seed price band, to
   check that the bands add up to the stated total.
2. **Band walk:** every page of the 400–500k band, counting served, unique and
   kept ads, repeated IDs and how many repeats are promoted ads.
3. **Order check:** the first 15 pages of the unbanded search in the default order
   and newest first (`by=LATEST&direction=DESC`), with the same counts.

## Results

### From the production log (December 14)

Śląskie scrape
[49030760937](https://github.com/110kc3/rentgen-ofert/actions/runs/49030760937)
(December 12, 315/315 Otodom requests, no refusal) logged new ads per 72-ad flat
page:

| Pages | Mean new per page | Min–max |
|---|---:|---|
| 1–50 | 58 | 24–72 |
| 51–150 | 64 | 7–72 |
| 151–200 | 51 | 9–72 |
| 201–225 | 27.5 | 0–57 |
| 226–252 | 10 | 0–40 |

The loss is mostly in the deep tail, not spread evenly. Through page 150, about 10%
of each page repeats (consistent with promoted ads), but past page 200 Otodom
serves mostly ads already seen. This matches the earlier note in `scraper/bands.py`
that pages past ~150 come back thin and erratic. Price bands keep each search well
under 150 pages, so they target exactly this loss. The open question is whether
Otodom still refuses band searches (HTTP 405 in August).

### Probe run

[49329733442](https://github.com/110kc3/rentgen-ofert/actions/runs/49329733442),
dispatched December 14 16:03 UTC. It started at 17:34 UTC and succeeded. The
artifact is `otodom-bands-49329733442`.

| Measure | Result |
|---|---|
| Unbanded Śląskie flats stated | 18,086 (252 pages) |
| Sum of the ten seed bands' stated totals | **18,086**: the bands partition the search exactly |
| Largest bands | 500–650k: 4,036 (57 pages); 400–500k: 3,641 (51 pages); 300–400k: 3,287 (46 pages) |
| Band walk (400–500k, 2 s between requests) | **Refused with HTTP 405 at page 29**, after about 40 requests in the session |

**Decision (December 15):** refused, so bands stay off (`RENTGEN_OTODOM_BANDS`
unset). The refusal hit a price-filtered query at depth, while the same day's
production run walked 252 unfiltered pages without a 405. This matches the August
pattern: Otodom refuses deep paging of filtered searches, not the seed pages.

Not tested: narrower bands that each stay under about 28 pages (about 2,000 ads),
or whether the 405 depends on depth or on the session's request count. Testing
that is a new probe. It is not accepted work.

## Decision rule

Enable `RENTGEN_OTODOM_BANDS=1` for Śląskie if:

- the probe is not refused;
- the seed bands sum to at least the unbanded stated total;
- the band walk keeps at least 95% of its stated ads.

Then confirm on two scheduled runs that Otodom flat reaches at least 95% of
the stated total, with no refusal, within the run budget (the Śląskie run now takes
about 2 h 10 min; bands add about 250 pages, about 8 minutes at the current
request rate). If the probe is refused, keep bands off and record the status.
