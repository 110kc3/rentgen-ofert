"""Measure why the unbanded Otodom flat search repeats ads, and whether bands help.

Usage: python -m scripts.probe_otodom_bands --output report.json [--summary FILE]

Read-only and paced: one page per price band, a full walk of one band, and a
short walk of the unbanded search in its default and newest-first orders. Stops
at the first refusal. See docs/OTODOM_BANDS.md.
"""
from __future__ import annotations

import argparse
import collections
import json
import pathlib
import time

import requests

from scraper import bands, otodom

DELAY_SECONDS = 2.0
WALK_BAND = (400_000, 500_000)
SHORT_WALK_PAGES = 15
NEWEST_FIRST = "by=LATEST&direction=DESC"


class Refused(Exception):
    pass


def fetch_page(session, extra, page, sleep=time.sleep):
    url = (f"{otodom.BASE}{otodom.SEARCH['flat']}?page={page}&limit={otodom.PAGE_SIZE}"
           + (f"&{extra}" if extra else ""))
    response = session.get(url, headers=otodom.HEADERS, timeout=30)
    sleep(DELAY_SECONDS)
    if response.status_code != 200:
        raise Refused(f"HTTP {response.status_code} for page {page} {extra!r}")
    ads = otodom.extract_search_ads(response.text)
    pagination = ads.get("pagination") or {}
    return ads.get("items") or [], pagination.get("totalItems"), pagination.get("totalPages")


def band_query(lo, hi):
    return bands.qs("otodom", lo, hi) if hi else f"priceMin={lo}"


def band_totals(fetch):
    _, total, pages = fetch("", 1)
    edges = (0, *bands.SEED_EDGES, None)
    rows = []
    for lo, hi in zip(edges, edges[1:]):
        _, band_total, band_pages = fetch(band_query(lo, hi), 1)
        rows.append({"lo": lo, "hi": hi, "stated": band_total, "pages": band_pages})
    return {"unbanded_stated": total, "unbanded_pages": pages, "bands": rows,
            "bands_sum": sum(row["stated"] or 0 for row in rows)}


def walk(fetch, extra, max_pages):
    appearances = collections.Counter()
    promoted_ids = set()
    kept = set()
    pages = []
    stated = total_pages = None
    page = 1
    while page <= max_pages:
        items, stated, total_pages = fetch(extra, page)
        ids = [item.get("id") for item in items]
        new = len(set(ids) - set(appearances))
        appearances.update(set(ids))
        promoted_ids.update(item.get("id") for item in items if item.get("isPromoted"))
        kept.update(ad["url"] for ad in otodom.parse_items(items, "flat"))
        pages.append({"page": page, "items": len(items), "new": new,
                      "promoted": sum(1 for item in items if item.get("isPromoted"))})
        if not items or page >= (total_pages or 1):
            break
        page += 1
    served = sum(p["items"] for p in pages)
    repeated = [key for key, count in appearances.items() if count > 1]
    return {
        "query": extra, "stated": stated, "portal_pages": total_pages, "walked_pages": len(pages),
        "served": served, "unique": len(appearances), "kept": len(kept),
        "repeated_ids": len(repeated),
        "repeated_promoted": sum(1 for key in repeated if key in promoted_ids),
        "max_appearances": max(appearances.values(), default=0),
        "pages": pages,
    }


def run(fetch):
    report = {"schema": 1, "region": otodom.REGION, "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    try:
        report["totals"] = band_totals(fetch)
        report["band_walk"] = walk(fetch, band_query(*WALK_BAND), 200)
        report["default_order"] = walk(fetch, "", SHORT_WALK_PAGES)
        report["newest_first"] = walk(fetch, NEWEST_FIRST, SHORT_WALK_PAGES)
    except Refused as refusal:
        report["refused"] = str(refusal)
    return report


def summary_lines(report):
    lines = [f"## Otodom flat band probe — {report['region']}", ""]
    if "refused" in report:
        lines.append(f"**Stopped:** {report['refused']}")
    totals = report.get("totals")
    if totals:
        lines.append(f"- Unbanded stated: {totals['unbanded_stated']} ({totals['unbanded_pages']} pages); "
                     f"seed bands sum: {totals['bands_sum']}")
    for name in ("band_walk", "default_order", "newest_first"):
        row = report.get(name)
        if row:
            lines.append(f"- {name} `{row['query']}`: {row['walked_pages']}/{row['portal_pages']} pages, "
                         f"served {row['served']}, unique {row['unique']}, kept {row['kept']}, "
                         f"stated {row['stated']}, repeated ids {row['repeated_ids']} "
                         f"({row['repeated_promoted']} promoted, max {row['max_appearances']}×)")
    return lines


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output", required=True)
    parser.add_argument("--summary")
    args = parser.parse_args(argv)
    session = requests.Session()
    report = run(lambda extra, page: fetch_page(session, extra, page))
    pathlib.Path(args.output).write_text(json.dumps(report, indent=2), encoding="utf-8")
    text = "\n".join(summary_lines(report)) + "\n"
    print(text)
    if args.summary:
        with open(args.summary, "a", encoding="utf-8") as handle:
            handle.write(text)


if __name__ == "__main__":
    main()
