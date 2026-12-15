"""Choose one scrape under the global workflow lock; no portal requests.

The hourly rotation tick picks the most overdue region on the 72-hour cadence,
using each region's last successful data-branch publication. A region whose data
branch has no publication yet is due first. Unreadable or malformed metadata
fails closed. Manual dispatches bypass the cadence, but not region validation.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.request

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scraper.regions import catalog, get_region, RegionCatalogError

SLASKIE_CRON = "0 6,18 * * *"
ROTATION_CRON = "17 * * * *"
ROTATION_CADENCE = "every_72h"
INTERVAL = dt.timedelta(hours=72)

def read_api(repository, path, accept="application/vnd.github+json"):
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repository):
        raise ValueError("invalid GitHub repository")
    url = f"https://api.github.com/repos/{repository}/{path}"
    headers = {"Accept": accept,
               "User-Agent": "rentgen-schedule"}
    token = os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)

def read_previous(repository, region):
    """Publication metadata, or None when the region has never been published."""
    try:
        return read_api(repository, f"contents/site/data/{region}/meta.json?ref=data-{region}",
                        "application/vnd.github.raw+json")
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise

def timestamp(value, now):
    if not isinstance(value, str):
        raise ValueError("cadence timestamp must be a string")
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("cadence timestamp must include a timezone")
    if parsed > now:
        raise ValueError("cadence timestamp is in the future")
    return parsed

def read_last_attempt(repository, region):
    data = read_api(repository, f"actions/artifacts?name=cadence-attempt-{region}&per_page=100")
    artifacts = data["artifacts"]
    if data["total_count"] != len(artifacts):
        raise ValueError("incomplete cadence attempt history")
    return [a["created_at"] for a in artifacts]

def rotation_status(slug, now, previous, attempts):
    """Return (due, anchor, reason); anchor None means never published."""
    meta = previous(slug)
    if meta is None:
        anchor, due_at = None, now
    else:
        if not isinstance(meta, dict) or not isinstance(meta.get("updated"), str):
            raise ValueError(f"{slug}: previous publication needs an updated timestamp")
        anchor = timestamp(meta["updated"], now)
        due_at = anchor + INTERVAL
    if now < due_at:
        return False, anchor, f"next eligible refresh: {due_at.isoformat()}"
    attempted = [timestamp(value, now) for value in attempts(slug)]
    if attempted:
        due_at = max(due_at, max(attempted) + INTERVAL)
    if now < due_at:
        return False, anchor, f"next eligible refresh: {due_at.isoformat()}"
    if anchor is None:
        return True, None, "first publication"
    return True, anchor, f"72 hours elapsed since publication and last attempt ({anchor.isoformat()})"


def rotation_choice(document, now, previous, attempts):
    entries = [entry for entry in document["regions"]
               if entry["enabled"] and entry["cadence"] == ROTATION_CADENCE]
    if not entries:
        return document["default"], False, "no region on the 72-hour rotation"
    due, waiting = [], []
    for entry in sorted(entries, key=lambda item: item["slug"]):
        ready, anchor, reason = rotation_status(entry["slug"], now, previous, attempts)
        (due if ready else waiting).append((anchor, entry["slug"], reason))
    if due:
        never = [item for item in due if item[0] is None]
        anchor, slug, reason = never[0] if never else min(due, key=lambda item: item[0])
        return slug, True, reason
    _, slug, reason = waiting[0]
    return slug, False, "; ".join(f"{item[1]} {item[2]}" for item in waiting)


def decide(event, schedule, requested, document, now, previous, attempts=lambda _: []):
    """Return (region, run, reason). ``previous`` reads only publication metadata."""
    if event == "schedule":
        if schedule == ROTATION_CRON:
            return rotation_choice(document, now, previous, attempts)
        if schedule != SLASKIE_CRON:
            raise ValueError(f"unknown schedule: {schedule!r}")
        entry = get_region("slaskie", document)
        if not entry["enabled"] or entry["cadence"] != "twice_daily":
            return "slaskie", False, "disabled or no longer on this cadence"
        return "slaskie", True, "twice-daily schedule"
    if event not in ("push", "workflow_dispatch"):
        raise ValueError(f"unsupported event: {event!r}")
    slug = (requested or document["default"]) if event == "workflow_dispatch" else document["default"]
    entry = get_region(slug, document)
    if not entry["enabled"]:
        raise RegionCatalogError(f"region {slug!r} is disabled")
    return slug, True, "manual dispatch" if event == "workflow_dispatch" else "code update"

def main():
    slug, run, reason = decide(
        os.environ["GITHUB_EVENT_NAME"], os.environ.get("SCHEDULE", ""),
        os.environ.get("REQUESTED_REGION", ""), catalog(), dt.datetime.now(dt.timezone.utc),
        lambda region: read_previous(os.environ["GITHUB_REPOSITORY"], region),
        lambda region: read_last_attempt(os.environ["GITHUB_REPOSITORY"], region),
    )
    message = f"{slug}: {'refresh' if run else 'skip'} — {reason}"
    on_rotation = get_region(slug, catalog())["cadence"] == ROTATION_CADENCE
    print(message)
    with pathlib.Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        output.write(f"run={str(run).lower()}\n")
        output.write(f"rotation={str(on_rotation).lower()}\n")
    with pathlib.Path(os.environ["GITHUB_ENV"]).open("a") as env:
        env.write(f"REGION={slug}\nDATA_BRANCH=data-{slug}\n")
    with pathlib.Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as summary:
        summary.write(f"### Schedule decision\n\n{message}\n")

if __name__ == "__main__":
    main()
