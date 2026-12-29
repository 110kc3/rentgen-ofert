# Negotiation arguments

The **Rozmowa o cenie** (talking about the price) block in the offer view is built by
`site/negotiation.js` (`RentgenNegotiation.assess`). `negoBody` in `site/app-card.js`
only renders it. The module returns plain sentences, and `tests/negotiation.cjs`
covers the rules below. Archived and unpriced offers have no block.

## Output

- **Verdict:** strong, moderate or weak buyer position. The score is the sum of
  buyer argument weights minus seller argument weights: 5 or more is strong, 2 or
  more is moderate. With no buyer argument it says to negotiate terms rather than
  price. Without comparable ads a weak verdict says that there are few arguments; it
  does not say that the price is normal. For the primary market it says to negotiate extras.
- **Buyer arguments**, strongest first, each a sentence the buyer can use with the
  seller or agent.
- **Indicative first offer**, when the data supports one, with a "jak to
  policzyliśmy" (how we calculated it) explanation and a disclaimer that it is not
  a valuation.
- **"Co przemawia za sprzedającym"** (what favours the seller), collapsed.
- **Notes:** implausible price differences. A stale RCN register is shown beside the
  comparison ("Na tle podobnych"), not here.
- **Kopiuj argumenty** (copy arguments) copies the verdict, arguments, range and ad
  link as plain text.

## Rules

| Signal | Side | Weight | Condition |
|---|---|---:|---|
| Same property cheaper on another portal | buyer | 3 | offer spread at least max(1,000 zł, 1%); needs lazily loaded offers, so the block re-renders after details load |
| Price per m² above nearby asks | buyer | 2 | at least 10% above the median of at least 10 peers |
| Price per m² below nearby asks | seller | 2 | at least 5% below that median |
| Price per m² close to nearby asks | seller | 1 | within −5% to +10% of that median |
| Long on market | buyer | 2; 3 if at least 180 days | at least twice the typical time to sale (and at least 60 days) when known from at least 10 RCN-matched sales, otherwise at least 90 days |
| Fresh listing | seller | 1 | under 21 days |
| Price already cut | buyer | 2 | a clean cut: recorded prices never rise, the last equals the current price, and the drop is 2–25% (`RentgenWorth.cleanCut`) |
| Current price 30% or more below the highest recorded price | note | — | treated as a likely data or scope change, not a cut |
| Relisted | buyer | 2 | an ad of the same property ended before the current one started; same-size neighbours (`also_listed`) do not count; the earlier price is quoted when it differs |
| Typical gap between asking and sale price is negative | buyer | 1 | at least 10 RCN-matched sales for the town (or the region fallback) |
| Last notarial sale of the same property | buyer | 1 | within 12 years, the current price at least 25% higher, and the match is certain (see below) |
| Primary market | seller | 1 | replaces all history arguments and the range |

"Na rynku od" (on the market since) is the portal's published date, or the first
Rentgen observation if earlier. Price changes are only those Rentgen recorded.

## Why nearby asks and not deeds

The median flat asks about 25% above the deed median for its town and size. An
argument based on that gap fired for most flats, so it said nothing about one offer.
The price argument now uses peers from `RentgenWorth.compare`: other flat groups in
the same town, within 1.5 km, with 0.7–1.3 times the area. The deed range stays
visible in the comparison section as context.

## Past sales

`RentgenNegotiation.pastSales` decides if a past sale can be shown as a fact. It is
certain only when no other past sale with a different price is within 180 days of the
latest one, and all known deed addresses agree. Otherwise the offer view says
"Możliwe wcześniejsze transakcje w tym budynku", or that the address is not certain
when the deeds name different addresses, and the sale is not used as an argument. The timeline
applies the same test to each past sale, not only to the latest one.

## Indicative first offer

There are two candidates, each used only when it is below the asking price:

- the asking price × (1 + the typical gap), with a sample of at least 10;
- the median per m² of nearby asks × area, with at least 10 peers.

Each candidate is limited to no deeper than 15% below the asking price, and the range
runs from the lower to the higher, rounded to 1,000 zł. A single value is shown as
"ok. X zł". There is no range for primary-market listings or without data.

## Checked

`tests/negotiation.cjs` covers each rule with synthetic data. On December 29, 2026 the
block was viewed in Chromium on Śląskie data for flats, houses, developments and
offers with several portals.
