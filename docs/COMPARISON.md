# Comparison and "Warto sprawdzić"

`site/worth.js` contains these rules. They use only the published index and `rcnstats.json`. The site never
says "bargain" or gives a valuation, because the data has no condition and no legal status.

**Group** (list shows one card per group). Key: type, folded town (via `districts`), `round(price/100)`, `floor(area)`. Never group developments or rows without price, area or town. Split a group when known rooms differ, or when street-level points are over 0.6 km apart. If one portal has 3+ members, the group is `multiUnit`.
- Normal label: "Prawdopodobnie ta sama oferta: 3 ogłoszenia".
- `multiUnit` label: "5 podobnych ofert w tej cenie, mogą to być różne lokale".
- Filter first, then group. The lead is the first row in the current sort, with a photo if any member has one.

**Clean cut**: one row's recorded prices never rise, the last equals the current price, and the drop is 2–25%. It replaces `discountOf` in the badge, the "Z obniżką" filter, the discount sort and negotiation.

**Comparison** (flats only). Peers: other flat groups, same town, within 1.5 km, area 0.7–1.3×, both with `llp==="s"`, no junk title, no inconsistent data. Fewer than 10 peers: no comparison.

**Warto sprawdzić**. Let `ppm` = lowest price / largest area in the group.
- `L = 100·(1 − ppm / median peer ppm)`; `R = 100·(1 − ppm / secondary deed median for town and size)`.
- Require: 10 ≤ L ≤ 35; 0 ≤ R ≤ 35; ppm ≤ peers' 25th percentile; deed bucket n ≥ 30; last deed ≤ 180 days old; `first_seen` ≤ 180 days ago (no exception).
- Exclude: developments; `multiUnit`; area outside 20–120 m²; price < 50,000; price/area disagreeing with `price_per_m2` by > 5%; a junk title in any member; all titles generic; "needs work" titles.
- Order: `min(L,25) + min(R,25)/2 + 5 if clean cut`; ties newest first. Never show the score.
- Without a chosen town show at most 3 per town and say so.

Result on the December 29, 2026 data: 273 groups in Śląskie (51 after the limit for each town) and 15 in
Opolskie (8).

## Why the deed percentage is not shown

The median secondary flat asks 25% above the deed median in Śląskie and 17% in Opolskie. Deed groups cover a
whole town and mix blocks with tenements. Of the 65 flats with the lowest price against deeds, five looked like
ordinary offers. The deed range stays in the offer view as context, with its size and date.
