"""Publish immutable regional versions to an S3-compatible bucket (Cloudflare R2).

Usage: python -m scripts.remote_storage {usage,status,publish,verify,activate} ...
Credentials come only from the environment; see docs/STORAGE.md.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import json
import os
import pathlib
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ElementTree

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scraper import regions
from scripts import versioned_storage
from scripts.validate_data import DataValidationError

SITE_ORIGIN = "https://110kc3.github.io"
IMMUTABLE = "public, max-age=31536000, immutable"
MUTABLE = "no-store"
ATTEMPTS = 3
FREE_STORAGE_BYTES = 10 * 1000 ** 3
FREE_CLASS_A_PER_MONTH = 1_000_000
ACCOUNT_STORAGE_CAP_BYTES = int(FREE_STORAGE_BYTES * 0.8)
ACCOUNT_CLASS_A_CAP_PER_MONTH = FREE_CLASS_A_PER_MONTH // 2
PHOTO_STORAGE_CAP_BYTES = 3_500_000_000
PHOTO_CLASS_A_CAP_PER_MONTH = 250_000
STORAGE_CAP_BYTES = ACCOUNT_STORAGE_CAP_BYTES - PHOTO_STORAGE_CAP_BYTES
CLASS_A_CAP_PER_MONTH = ACCOUNT_CLASS_A_CAP_PER_MONTH - PHOTO_CLASS_A_CAP_PER_MONTH
KEPT_VERSIONS = 2
S3_NAMESPACE = "{http://s3.amazonaws.com/doc/2006-03-01/}"
ENVIRONMENT = ("R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
               "RENTGEN_STORAGE_PUBLIC_URL")


class ActivationConflict(RuntimeError):
    pass


class RemoteError(RuntimeError):
    pass


class BudgetExceeded(RuntimeError):
    pass


def _hmac(key, text):
    return hmac.new(key, text.encode("utf-8"), hashlib.sha256).digest()


def signing_key(secret, day, region, service="s3"):
    key = _hmac(("AWS4" + secret).encode("utf-8"), day)
    for part in (region, service, "aws4_request"):
        key = _hmac(key, part)
    return key


def sign(method, url, headers, payload_hash, *, access_key, secret, region, now):
    parts = urllib.parse.urlsplit(url)
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    day = stamp[:8]
    signed = {"host": parts.netloc, "x-amz-content-sha256": payload_hash, "x-amz-date": stamp}
    signed.update({name.lower(): value.strip() for name, value in headers.items()})
    names = sorted(signed)
    canonical_query = "&".join(sorted(
        f"{urllib.parse.quote(k, safe='-_.~')}={urllib.parse.quote(v, safe='-_.~')}"
        for k, v in urllib.parse.parse_qsl(parts.query, keep_blank_values=True)))
    canonical = "\n".join([
        method,
        urllib.parse.quote(parts.path or "/", safe="/-_.~"),
        canonical_query,
        "".join(f"{name}:{signed[name]}\n" for name in names),
        ";".join(names),
        payload_hash,
    ])
    scope = f"{day}/{region}/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", stamp, scope,
                         hashlib.sha256(canonical.encode("utf-8")).hexdigest()])
    signature = hmac.new(signing_key(secret, day, region), to_sign.encode("utf-8"),
                         hashlib.sha256).hexdigest()
    signed["authorization"] = (f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, "
                               f"SignedHeaders={';'.join(names)}, Signature={signature}")
    signed.pop("host")
    return signed


def _with_retries(action):
    for attempt in range(1, ATTEMPTS + 1):
        try:
            return action()
        except urllib.error.HTTPError as exc:
            if exc.code < 500 or attempt == ATTEMPTS:
                raise
        except urllib.error.URLError:
            if attempt == ATTEMPTS:
                raise
        time.sleep(2 * attempt)


class Bucket:
    def __init__(self, endpoint, bucket, access_key, secret, region="auto"):
        endpoint = endpoint.rstrip("/")
        if urllib.parse.urlsplit(endpoint).scheme != "https":
            raise ValueError("bucket endpoint must be HTTPS")
        self.base = f"{endpoint}/{bucket}"
        self.access_key = access_key
        self.secret = secret
        self.region = region
        self.class_a = 0
        self.class_b = 0
        self._counting = threading.Lock()

    def _count(self, method):
        with self._counting:
            if method in ("PUT", "LIST"):
                self.class_a += 1
            elif method in ("GET", "HEAD"):
                self.class_b += 1

    def _request(self, method, key, body=b"", headers=None, conditions=None):
        self._count(method)
        if method == "LIST":
            method = "GET"
        url = f"{self.base}/{key}" if not key.startswith("?") else f"{self.base}{key}"
        signed = sign(method, url, headers or {}, hashlib.sha256(body).hexdigest(),
                      access_key=self.access_key, secret=self.secret, region=self.region,
                      now=dt.datetime.now(dt.timezone.utc))
        signed.update(conditions or {})
        request = urllib.request.Request(url, data=body if method == "PUT" else None,
                                         headers=signed, method=method)
        return _with_retries(lambda: _read(request))

    def put(self, key, body, *, cache_control, conditions=None, content_type="application/json"):
        headers = {"content-type": content_type, "cache-control": cache_control}
        try:
            self._request("PUT", key, body, headers, conditions)
        except urllib.error.HTTPError as exc:
            if exc.code == 412:
                raise ActivationConflict(f"{key} changed since it was read") from exc
            raise RemoteError(f"PUT {key} failed with HTTP {exc.code}") from exc

    def get(self, key):
        try:
            status, headers, body = self._request("GET", key)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None, None
            raise RemoteError(f"GET {key} failed with HTTP {exc.code}") from exc
        return body, headers.get("ETag")

    def list(self, prefix=""):
        objects = {}
        token = None
        while True:
            query = {"list-type": "2", "prefix": prefix}
            if token:
                query["continuation-token"] = token
            try:
                _, _, body = self._request("LIST", "?" + urllib.parse.urlencode(query))
            except urllib.error.HTTPError as exc:
                raise RemoteError(f"LIST {prefix!r} failed with HTTP {exc.code}") from exc
            tree = ElementTree.fromstring(body)
            for item in tree.iter(f"{S3_NAMESPACE}Contents"):
                objects[item.findtext(f"{S3_NAMESPACE}Key")] = int(item.findtext(f"{S3_NAMESPACE}Size"))
            if tree.findtext(f"{S3_NAMESPACE}IsTruncated") != "true":
                return objects
            token = tree.findtext(f"{S3_NAMESPACE}NextContinuationToken")

    def delete(self, key):
        try:
            self._request("DELETE", key)
        except urllib.error.HTTPError as exc:
            if exc.code != 404:
                raise RemoteError(f"DELETE {key} failed with HTTP {exc.code}") from exc


def _read(request):
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.status, response.headers, response.read()


class PublicReader:
    def __init__(self, base, origin=SITE_ORIGIN):
        if urllib.parse.urlsplit(base).scheme != "https":
            raise ValueError("public storage URL must be HTTPS")
        self.base = base.rstrip("/")
        self.origin = origin
        self.requests = 0

    def get(self, key):
        self.requests += 1
        request = urllib.request.Request(f"{self.base}/{key}?fresh={time.time_ns()}" if key.endswith("current.json")
                                         else f"{self.base}/{key}",
                                         headers={"Origin": self.origin,
                                                  "User-Agent": "rentgen-storage-verify"})
        try:
            _, headers, body = _with_retries(lambda: _read(request))
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            raise RemoteError(f"public GET {key} failed with HTTP {exc.code}") from exc
        if headers.get("Access-Control-Allow-Origin") not in ("*", self.origin):
            raise RemoteError(f"public GET {key} lacks CORS for {self.origin}")
        return body


def version_key(slug, version, name):
    return f"{slug}/versions/{version}/{name}"


def pointer_key(slug):
    return f"{slug}/current.json"


def pointer_body(version):
    return versioned_storage._encode({"schema": 1, "version": version})


def parse_pointer(body):
    if body is None:
        return None
    value = json.loads(body)
    if not isinstance(value, dict):
        raise RemoteError("remote pointer is malformed")
    version = value.get("version")
    if value.get("schema") != 1 or not versioned_storage.VERSION.fullmatch(str(version)):
        raise RemoteError("remote pointer is malformed")
    return version


def verify_public(reader, slug, version):
    """Download a version through the public URL and check every byte against its inventory."""
    release = reader.get(version_key(slug, version, "release.json"))
    if release is None or hashlib.sha256(release).hexdigest() != version:
        raise RemoteError(f"{slug} version {version[:12]} has no matching public release.json")
    inventory = json.loads(release)
    if inventory.get("region") != slug:
        raise RemoteError("release region mismatch")
    total = len(release)
    for name, info in sorted(inventory["files"].items()):
        body = reader.get(version_key(slug, version, name))
        if body is None or len(body) != info["bytes"] or hashlib.sha256(body).hexdigest() != info["sha256"]:
            raise RemoteError(f"public object {name} is missing or differs from the inventory")
        total += len(body)
    return {"version": version, "files": len(inventory["files"]) + 1, "bytes": total}


def upload_version(bucket, directory, slug, version, *, interrupt_after=None):
    """Upload inventory objects first and release.json last; a partial upload is never referenced."""
    directory = pathlib.Path(directory)
    versioned_storage.verify(directory, slug, version)
    inventory = json.loads((directory / "release.json").read_bytes())
    for number, name in enumerate(sorted(inventory["files"]), 1):
        if interrupt_after is not None and number > interrupt_after:
            raise InterruptedError(f"simulated upload interruption after {interrupt_after} objects")
        bucket.put(version_key(slug, version, name), (directory / name).read_bytes(), cache_control=IMMUTABLE)
    bucket.put(version_key(slug, version, "release.json"), (directory / "release.json").read_bytes(),
               cache_control=IMMUTABLE)


def current(bucket, slug):
    body, etag = bucket.get(pointer_key(slug))
    return parse_pointer(body), etag


def activate(bucket, reader, slug, version, *, expect):
    """Verify the target publicly, then switch the pointer only if it still names ``expect``."""
    regions.get_region(slug)
    report = verify_public(reader, slug, version)
    present, etag = current(bucket, slug)
    if present != expect:
        raise ActivationConflict(f"pointer names {present}, expected {expect}")
    conditions = {"If-Match": etag} if etag else {"If-None-Match": "*"}
    bucket.put(pointer_key(slug), pointer_body(version), cache_control=MUTABLE, conditions=conditions)
    served = parse_pointer(reader.get(pointer_key(slug)))
    if served != version:
        raise RemoteError(f"public pointer serves {served} after activation")
    return {**report, "previous": present}


def ledger_key(now):
    return f"_budget/{now:%Y-%m}.json"


def read_ledger(bucket, now):
    body, _ = bucket.get(ledger_key(now))
    ledger = json.loads(body) if body else {}
    return {"class_a": int(ledger.get("class_a", 0)), "class_b": int(ledger.get("class_b", 0))}


def record_ledger(bucket, now, ledger, *, public_reads=0):
    spent = {"class_a": ledger["class_a"] + bucket.class_a + 1,
             "class_b": ledger["class_b"] + bucket.class_b + public_reads}
    bucket.put(ledger_key(now), versioned_storage._encode(spent), cache_control=MUTABLE)
    return spent


def stored_versions(listing, slug):
    sizes = {}
    prefix = f"{slug}/versions/"
    for key, size in listing.items():
        if key.startswith(prefix):
            version = key[len(prefix):].split("/", 1)[0]
            sizes[version] = sizes.get(version, 0) + size
    return sizes


def check_budget(listing, ledger, *, new_bytes, new_objects):
    """Refuse an upload that could push the month past the free-tier caps."""
    projected_bytes = sum(listing.values()) + new_bytes
    if projected_bytes > STORAGE_CAP_BYTES:
        raise BudgetExceeded(f"storage would reach {projected_bytes:,} bytes, cap {STORAGE_CAP_BYTES:,}")
    projected_writes = ledger["class_a"] + new_objects + 10 + len(listing) // 1000
    if projected_writes > CLASS_A_CAP_PER_MONTH:
        raise BudgetExceeded(f"month would reach {projected_writes:,} Class A operations, cap {CLASS_A_CAP_PER_MONTH:,}")
    return {"projected_bytes": projected_bytes, "projected_class_a": projected_writes}


def prune(bucket, listing, slug, keep):
    """Delete (free) every stored version of the region except ``keep``, including abandoned partial uploads."""
    removed = []
    for version in sorted(stored_versions(listing, slug)):
        if version in keep:
            continue
        for key in sorted(listing):
            if key.startswith(f"{slug}/versions/{version}/"):
                bucket.delete(key)
        removed.append(version)
    return removed


def publish(bucket, reader, source, slug, *, interrupt_after=None, now=None):
    """Seal a frozen regional tree locally, upload it within budget, verify it publicly, activate it, prune."""
    regions.get_region(slug)
    now = now or dt.datetime.now(dt.timezone.utc)
    ledger = read_ledger(bucket, now)
    previous, _ = current(bucket, slug)
    listing = bucket.list()
    try:
        with tempfile.TemporaryDirectory(prefix="rentgen-remote-") as store:
            local = versioned_storage.publish(source, store, slug)
            version = local["version"]
            if previous == version:
                return {**verify_public(reader, slug, version), "previous": previous, "unchanged": True}
            directory = pathlib.Path(store) / slug / "versions" / version
            files = [path for path in directory.rglob("*") if path.is_file()]
            budget = check_budget(listing, ledger, new_bytes=sum(path.stat().st_size for path in files),
                                  new_objects=len(files))
            upload_version(bucket, directory, slug, version, interrupt_after=interrupt_after)
        report = activate(bucket, reader, slug, version, expect=previous)
        report["pruned"] = prune(bucket, listing, slug, {version, previous})
        return {**report, **budget}
    finally:
        record_ledger(bucket, now, ledger, public_reads=reader.requests)


def from_environment(environ=os.environ):
    missing = [name for name in ENVIRONMENT if not environ.get(name)]
    if missing:
        raise ValueError(f"missing environment: {', '.join(missing)}")
    bucket = Bucket(environ["R2_ENDPOINT"], environ["R2_BUCKET"],
                    environ["R2_ACCESS_KEY_ID"], environ["R2_SECRET_ACCESS_KEY"])
    return bucket, PublicReader(environ["RENTGEN_STORAGE_PUBLIC_URL"])


def usage(bucket, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    listing = bucket.list()
    slugs = sorted({key.split("/", 1)[0] for key in listing if "/versions/" in key})
    return {"bytes": sum(listing.values()), "objects": len(listing), "storage_cap": STORAGE_CAP_BYTES,
            "month": read_ledger(bucket, now), "class_a_cap": CLASS_A_CAP_PER_MONTH,
            "versions": {slug: sorted(stored_versions(listing, slug)) for slug in slugs}}


def rollback(bucket, reader, slug, version, *, expect, now=None):
    """Switch to a stored version, keep it and the one it replaced, and record the month's operations."""
    now = now or dt.datetime.now(dt.timezone.utc)
    ledger = read_ledger(bucket, now)
    try:
        report = activate(bucket, reader, slug, version, expect=expect)
        report["pruned"] = prune(bucket, bucket.list(f"{slug}/versions/"), slug, {version, expect})
        return report
    finally:
        record_ledger(bucket, now, ledger, public_reads=reader.requests)


COMMANDS = {
    "usage": lambda bucket, reader, args: usage(bucket),
    "status": lambda bucket, reader, args: {"region": args.region, "current": current(bucket, args.region)[0]},
    "publish": lambda bucket, reader, args: publish(bucket, reader, args.source, args.region,
                                                    interrupt_after=args.interrupt_after),
    "verify": lambda bucket, reader, args: verify_public(reader, args.region, args.version),
    "activate": lambda bucket, reader, args: rollback(bucket, reader, args.region, args.version,
                                                      expect=None if args.expect == "none" else args.expect),
}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("usage")
    status = sub.add_parser("status")
    status.add_argument("region")
    upload = sub.add_parser("publish")
    upload.add_argument("region")
    upload.add_argument("source", type=pathlib.Path)
    upload.add_argument("--interrupt-after", type=int)
    check = sub.add_parser("verify")
    check.add_argument("region")
    check.add_argument("version")
    switch = sub.add_parser("activate")
    switch.add_argument("region")
    switch.add_argument("version")
    switch.add_argument("--expect", required=True,
                        help="version the pointer must name now ('none' when absent)")
    args = parser.parse_args(argv)
    try:
        bucket, reader = from_environment()
        result = COMMANDS[args.command](bucket, reader, args)
    except (OSError, ValueError, RuntimeError, DataValidationError, regions.RegionCatalogError) as exc:
        parser.exit(1, f"remote storage: {exc}\n")
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
