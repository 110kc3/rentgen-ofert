# Photo deduplication

`scraper/normalize.py` groups listings by size, or by town and price. Inside each
group, `scraper/photoclusters.py` merges listings that share a photo.

## Rule

Two groups merge when both conditions hold:

- one photo of each group is within 40 of 256 bits (`PHOTO_THRESHOLD`);
- no listing of one group contradicts a listing of the other
  (`scraper/identity.py`: type, town, street, building number, rooms, floor).

A merge can block a later merge, so the order of comparison is part of the result.

## How the index keeps the same groups

1. Each different photo hash in the group is compared once with each other hash.
2. Listings connected by near photos form a component. Listings in different
   components can never merge, so they are never compared.
3. Inside a component, the original order of comparison is kept. Photos and identities
   are bit masks, so one comparison of two groups is two `AND` operations.
4. Each pair of different identities is checked once, not once per pair of listings.

A photo that many listings share is still valid evidence. It is not ignored, because
that would change the groups. The largest clusters in the data below are developments
with one plan or picture, and `dedupe` splits those by price afterwards.

## Proof on published data (December 23, 2026)

The raw input of the dedupe step is not published. The closest input was rebuilt from
the data branches: one listing per published offer, with the attributes of its card and
the photo hashes of `cache/phash_<region>.json.gz`. The listing count and the count of
listings with photos equal the published metadata for Małopolskie. For Dolnośląskie the
rebuilt input has 59,265 of 63,037 listings.

| Region (data of December 19) | Listings | Cards, old and new | Old, on the Pi | New, on the Pi |
|---|---:|---:|---:|---:|
| Małopolskie | 64,149 | 40,988 | more than 8,000 s | 3.6 s |
| Dolnośląskie | 59,265 | 45,286 | 84 s | 2.9 s |

The complete output of `dedupe` is byte-identical in both regions, including the order
of cards and offers. For Małopolskie, the old loop ran with its two checks cached,
because the original needs hours. The original code also ran on more than 11,880 of the
11,897 groups, with no difference. `tests/test_photoclusters.py` compares the index with
the old loop on 150 random groups.

On a GitHub runner the old step took 7,304 s for Małopolskie and 36.5 s for Dolnośląskie.
