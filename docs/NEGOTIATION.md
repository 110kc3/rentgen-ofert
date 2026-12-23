# Negotiation arguments

The **💬 Argumenty do negocjacji** (negotiation arguments) block on a current card
is built by `site/negotiation.js` (`RentgenNegotiation.assess`). `app.js` only
renders it. The module returns plain sentences, and `tests/negotiation.cjs` covers
the rules below. Archived and unpriced cards have no block.

## Output

- **Verdict:** strong, moderate or weak buyer position. The score is the sum of
  buyer argument weights minus seller argument weights: 5 or more is strong, 2 or
  more is moderate. With no buyer argument it says to negotiate terms rather than
  price. For the primary market it says to negotiate extras.
- **Buyer arguments**, strongest first, each a sentence the buyer can use with the
  seller or agent.
- **Indicative first offer**, when the data supports one, with a "jak to
  policzyliśmy" (how we calculated it) explanation and a disclaimer that it is not
  a valuation.
- **"Co przemawia za sprzedającym"** (what favours the seller), collapsed.
- **Notes:** a stale RCN register, or implausible price differences.
- **Kopiuj argumenty** (copy arguments) copies the verdict, arguments, range and ad
  link as plain text.

## Rules

| Signal | Side | Weight | Condition |
|---|---|---:|---|
| Same property cheaper on another portal | buyer | 3 | offer spread at least max(1,000 zł, 1%); needs lazily loaded offers, so the block re-renders after details load |
| Asking price per m² above the RCN median for the town, type and size bucket | buyer | 2; 3 if at least 20% above | at least 10% above, sample of at least 10 |
| Below the RCN median | seller | 2 | at least 5% below |
| Within −5% to +10% of the median | seller | 1 | asking prices normally sit a few % above deeds |
| Long on market | buyer | 2; 3 if at least 180 days | at least twice the typical time to sale (and at least 60 days) when known from at least 10 RCN-matched sales, otherwise at least 90 days |
| Fresh listing | seller | 1 | under 21 days |
| Price already cut | buyer | 2 | 1% to under 30% below the highest recorded price |
| Price difference of 30% or more | note | — | treated as a likely data or scope change, not a cut |
| Relisted | buyer | 2 | an ad of the same property ended before the current one started; same-size neighbours (`also_listed`) do not count; the earlier price is quoted when it differs |
| Typical gap between asking and sale price is negative | buyer | 1 | at least 10 RCN-matched sales for the town (or the region fallback) |
| Last notarial sale of the same property | buyer | 1 | within 12 years and the current price at least 25% higher |
| Primary market | seller | 1 | replaces all history arguments and the range |

"Na rynku od" (on the market since) is the portal's published date, or the first
Rentgen observation if earlier. Price changes are only those Rentgen recorded.

## Indicative first offer

There are two candidates, each used only when it is below the asking price:

- the asking price × (1 + the typical gap), with a sample of at least 10;
- the RCN median per m² × area, only when the listing is above the median and the
  sample is at least 10.

Each candidate is limited to no deeper than 15% below the asking price, and the range
runs from the lower to the higher, rounded to 1,000 zł. A single value is shown as
"ok. X zł". There is no range for primary-market listings or without data.

## Checked

On December 14, Chromium on Opolskie data from December 13 showed:

- a 263-day relisted house with a 5.7% cut was strong;
- a development got the developer verdict;
- two listings with 40–43% "cuts" got warnings instead of arguments.
