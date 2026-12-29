# Repository instructions

A regional Polish real estate sale listing aggregator and static analysis portal.
Read [TODO.md](TODO.md) and [README.md](README.md) before changing implementation.

## Sources and invariants

- `AGENTS.md` is canonical; `CLAUDE.md` must contain exactly the same bytes. Edit the
  source, reconcile any independent mirror edits, then synchronize in the same change.
- `TODO.md` is the authoritative worklist. Do not treat historical notes as live orders.
- Scraper adapters must respect source continuity and atomic cache replacement.
- Never commit credentials, portal access tokens or production user data.

## Commands

- Runtime: Python 3.11 (`.venv`), installed from `scraper/requirements-lock.txt`.
- Test: `.venv/bin/pytest -q`.
- Build static pages: `node scripts/update-summary.mjs` (needs `site/data/`; see README.md).
  It rewrites tracked files in `site/`; do not commit that output.
- Link lookup index: `python -m scripts.build_lookup`; extension package:
  `python -m scripts.package_extension` (`extension/lookup.js` must equal `site/lookup.js`).
- R2 storage: `python -m scripts.remote_storage usage|status|publish|activate` with the
  `R2_*` and `RENTGEN_STORAGE_PUBLIC_URL` environment; it enforces the free-tier caps
  in `docs/STORAGE.md`. Never commit the credentials.
- Browser check of the buyer steps: `python tests/check_buyer_browser.py <preview URL>` (README.md).
- Sync service for saved offers: `sync/`, deployed by hand with wrangler (`docs/SYNC.md`). Never put
  KW data in saved offers, searches or sync.
- Private photo archive: `python -m scripts.photo_archive run|usage|get` with the
  `R2_PHOTOS_*` environment; never publish its thumbnails (`docs/PHOTOS.md`).

## Workflow

- Verify exact file paths before editing; preserve unrelated files and formatting.
- Append completed tasks to `TODO.md`'s shipped/completed sections.

## Code style

- Do not add comments to code. Make code self-explanatory through descriptive
  names, small focused functions and clear control flow. Put rationale and usage
  explanations in Markdown documentation.
