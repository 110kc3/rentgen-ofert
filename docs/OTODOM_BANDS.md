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

Pending the first run.
