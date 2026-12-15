# Private reference photos

The owner wants a small reference copy of each listing's cover photo. Portals
remove photos together with the listing, and the site only links to portal images.
The archive is **private**: it is never shown on the site, the API or the extension.
Republishing portal photos would copy work owned by photographers and agencies, so
it stays a private reference.

## What is stored

| Where | What | Public? |
|---|---|---|
| Private R2 bucket (`R2_PHOTOS_BUCKET`, no public access, no r2.dev URL) | One WebP thumbnail per listing: fits 200×200, quality 40, no metadata, key `<region>/<sha256[:2]>/<sha256>.webp` | No |
| `cache/photos_<region>.json.gz` on the region's data branch | Per listing URL: thumbnail SHA-256 (`t`), 256-bit dHash fingerprint of the original (`h`, the same one `scraper/photomatch.py` uses), thumbnail bytes (`b`), date (`d`) and source image URL (`src`) | Yes, but it holds no images |

The cover comes from the index `image`, or else the first gallery URL in the
listing's detail shard. Placeholder "no photo" images are skipped. Otodom/OLX CDN
images are requested at 400×300 instead of full size. Identical thumbnails share a
key.

Measured on December 15, 2026, with 12 random Śląskie covers:
- the median thumbnail is 3.5 KB (largest 4.7 KB);
- the median original download is 78 KB;
- 30,341 of 36,946 current Śląskie listings have a usable photo, about 105 MB.

## Free-tier share

The account's guard (80% of storage and 50% of Class A operations of the
[R2 free tier](https://developers.cloudflare.com/r2/pricing/)) is split so that both
buckets together can never exceed it:

| | Photos | Public data versions | Together |
|---|---:|---:|---:|
| Storage | 3.5 GB | 4.5 GB | 8 GB of 10 GB |
| Class A per month | 250,000 | 250,000 | 500,000 of 1,000,000 |

Each bucket has its own monthly ledger `_budget/<YYYY-MM>.json`. The photo bucket
also keeps `_budget/photos-usage.json` (bytes per region). A run only picks as many
new listings as both photo caps allow. It assumes at least 8 KB per thumbnail
until it has measured real sizes. The run limit is 3,000 new photos, using 6
download workers, with a 20-minute deadline. Śląskie's backfill takes about ten
runs, and after that only new listings are added.

## Workflow

`update.yml` runs `python -m scripts.photo_archive run <region>` after validation
and before the data-branch push, so the photo index is committed with the data.
The step:
- uses `continue-on-error`, so it never blocks or delays a publication;
- skips itself when `R2_PHOTOS_BUCKET` is not set;
- saves the cache even when individual downloads fail.

A run killed before it saves the cache only wastes some writes: the same thumbnail
lands on the same key next time.

## Owner commands

With `R2_ENDPOINT`, `R2_PHOTOS_BUCKET`, `R2_PHOTOS_ACCESS_KEY_ID` and
`R2_PHOTOS_SECRET_ACCESS_KEY` in the environment (credentials are never
committed):

```bash
python -m scripts.photo_archive usage
python -m scripts.photo_archive get slaskie cache/photos_slaskie.json.gz "<listing card URL>" out.webp
```

`get` checks the thumbnail's SHA-256 against the index before writing it.
