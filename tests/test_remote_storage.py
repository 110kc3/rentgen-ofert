"""R2 publisher: request signing, upload ordering, public verification and conditional activation."""
import datetime as dt
import hashlib
import json

import pytest

from scripts import remote_storage as remote
from scripts.validate_data import DataValidationError
from test_validate_data import _compact_dataset


class FakeBucket:
    def __init__(self):
        self.objects = {}
        self.etags = {}
        self.puts = []
        self.fail_on = None
        self.class_a = 0
        self.class_b = 0

    def put(self, key, body, *, cache_control, conditions=None, content_type="application/json"):
        conditions = conditions or {}
        if "If-Match" in conditions and self.etags.get(key) != conditions["If-Match"]:
            raise remote.ActivationConflict(key)
        if conditions.get("If-None-Match") == "*" and key in self.objects:
            raise remote.ActivationConflict(key)
        if self.fail_on and key.endswith(self.fail_on):
            raise remote.RemoteError(f"PUT {key} failed with HTTP 500")
        self.class_a += 1
        self.objects[key] = bytes(body)
        self.etags[key] = hashlib.md5(body).hexdigest()
        self.puts.append((key, cache_control))

    def get(self, key):
        return self.objects.get(key), self.etags.get(key)

    def list(self, prefix=""):
        return {key: len(body) for key, body in self.objects.items() if key.startswith(prefix)}

    def delete(self, key):
        self.objects.pop(key, None)
        self.etags.pop(key, None)

    def versions(self, slug="slaskie"):
        return set(remote.stored_versions(self.list(), slug))


class FakeReader:
    def __init__(self, bucket):
        self.bucket = bucket
        self.requests = 0

    def get(self, key):
        self.requests += 1
        return self.bucket.objects.get(key)


@pytest.fixture
def source(tmp_path):
    path = tmp_path / "source"
    path.mkdir()
    _compact_dataset(path)
    (path / "rcnstats.json").write_text("{}")
    return path


@pytest.fixture
def bucket():
    return FakeBucket()


def _change_meta(source):
    path = source / "meta.json"
    meta = json.loads(path.read_bytes())
    meta["updated"] = "2026-12-14T12:00:00Z"
    path.write_text(json.dumps(meta))


def test_signature_matches_the_published_aws_example():
    headers = remote.sign(
        "GET", "https://examplebucket.s3.amazonaws.com/test.txt", {"range": "bytes=0-9"},
        hashlib.sha256(b"").hexdigest(),
        access_key="AKIAIOSFODNN7EXAMPLE", secret="wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        region="us-east-1", now=dt.datetime(2013, 5, 24, tzinfo=dt.timezone.utc))
    assert headers["authorization"].endswith(
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")


def test_publish_uploads_release_last_and_activates_after_public_verification(source, bucket):
    report = remote.publish(bucket, FakeReader(bucket), source, "slaskie")
    puts = [(key, cache) for key, cache in bucket.puts if not key.startswith("_budget/")]
    keys = [key for key, _ in puts]
    version = report["version"]
    assert keys[-2] == f"slaskie/versions/{version}/release.json"
    assert keys[-1] == "slaskie/current.json"
    assert puts[-1][1] == remote.MUTABLE
    assert all(cache == remote.IMMUTABLE for _, cache in puts[:-1])
    assert bucket.puts[-1][0].startswith("_budget/")
    assert remote.current(bucket, "slaskie")[0] == version
    assert report["previous"] is None


def test_interrupted_upload_keeps_the_previous_pointer(source, bucket):
    reader = FakeReader(bucket)
    first = remote.publish(bucket, reader, source, "slaskie")["version"]
    _change_meta(source)
    with pytest.raises(InterruptedError):
        remote.publish(bucket, reader, source, "slaskie", interrupt_after=3)
    assert remote.current(bucket, "slaskie")[0] == first
    partial = {key.split("/")[2] for key in bucket.objects if "/versions/" in key} - {first}
    assert len(partial) == 1
    with pytest.raises(remote.RemoteError, match="no matching public release.json"):
        remote.verify_public(reader, "slaskie", partial.pop())


def test_invalid_candidate_is_refused_before_any_upload(source, bucket):
    (source / "a/00.json").unlink()
    with pytest.raises(DataValidationError):
        remote.publish(bucket, FakeReader(bucket), source, "slaskie")
    assert [key for key, _ in bucket.puts] == ["_budget/" + dt.datetime.now(dt.timezone.utc).strftime("%Y-%m") + ".json"]


def test_activation_refuses_a_pointer_that_moved(source, bucket):
    reader = FakeReader(bucket)
    first = remote.publish(bucket, reader, source, "slaskie")["version"]
    _change_meta(source)
    second = remote.publish(bucket, reader, source, "slaskie")["version"]
    with pytest.raises(remote.ActivationConflict):
        remote.activate(bucket, reader, "slaskie", first, expect=first)
    assert remote.current(bucket, "slaskie")[0] == second


def test_rollback_requires_every_public_byte(source, bucket):
    reader = FakeReader(bucket)
    first = remote.publish(bucket, reader, source, "slaskie")["version"]
    _change_meta(source)
    second = remote.publish(bucket, reader, source, "slaskie")["version"]
    bucket.objects[f"slaskie/versions/{first}/meta.json"] += b" "
    with pytest.raises(remote.RemoteError, match="meta.json"):
        remote.activate(bucket, reader, "slaskie", first, expect=second)
    bucket.objects[f"slaskie/versions/{first}/meta.json"] = bucket.objects[f"slaskie/versions/{first}/meta.json"][:-1]
    report = remote.activate(bucket, reader, "slaskie", first, expect=second)
    assert report["previous"] == second
    assert remote.current(bucket, "slaskie")[0] == first


def test_republishing_the_same_version_leaves_the_pointer_untouched(source, bucket):
    reader = FakeReader(bucket)
    first = remote.publish(bucket, reader, source, "slaskie")
    pointer_writes = sum(key.endswith("current.json") for key, _ in bucket.puts)
    again = remote.publish(bucket, reader, source, "slaskie")
    assert again["unchanged"] and again["version"] == first["version"]
    assert sum(key.endswith("current.json") for key, _ in bucket.puts) == pointer_writes


def test_unknown_region_and_missing_environment_are_refused(source, bucket):
    with pytest.raises(Exception):
        remote.publish(bucket, FakeReader(bucket), source, "atlantyda")
    with pytest.raises(ValueError, match="R2_BUCKET"):
        remote.from_environment({"R2_ENDPOINT": "https://x"})
    with pytest.raises(ValueError, match="HTTPS"):
        remote.PublicReader("http://example.test")


def _publish_three_versions(source, bucket):
    reader = FakeReader(bucket)
    published = []
    for stamp in ("2026-12-12T00:00:00Z", "2026-12-13T00:00:00Z", "2026-12-14T00:00:00Z"):
        meta = json.loads((source / "meta.json").read_bytes())
        meta["updated"] = stamp
        (source / "meta.json").write_text(json.dumps(meta))
        published.append(remote.publish(bucket, reader, source, "slaskie"))
    return published


def test_only_the_current_and_previous_versions_are_kept(source, bucket):
    first, second, third = _publish_three_versions(source, bucket)
    assert bucket.versions() == {second["version"], third["version"]}
    assert third["pruned"] == [first["version"]]


def test_abandoned_partial_uploads_are_pruned_by_the_next_publication(source, bucket):
    reader = FakeReader(bucket)
    first = remote.publish(bucket, reader, source, "slaskie")["version"]
    _change_meta(source)
    with pytest.raises(InterruptedError):
        remote.publish(bucket, reader, source, "slaskie", interrupt_after=2)
    meta = json.loads((source / "meta.json").read_bytes())
    meta["updated"] = "2026-12-15T00:00:00Z"
    (source / "meta.json").write_text(json.dumps(meta))
    third = remote.publish(bucket, reader, source, "slaskie")["version"]
    assert bucket.versions() == {first, third}


def test_upload_over_the_storage_cap_is_refused_before_writing(source, bucket, monkeypatch):
    reader = FakeReader(bucket)
    remote.publish(bucket, reader, source, "slaskie")
    monkeypatch.setattr(remote, "STORAGE_CAP_BYTES", sum(bucket.list().values()) + 10)
    _change_meta(source)
    before = dict(bucket.objects)
    with pytest.raises(remote.BudgetExceeded, match="storage"):
        remote.publish(bucket, reader, source, "slaskie")
    changed = {key for key in bucket.objects if bucket.objects[key] != before.get(key)}
    assert all(key.startswith("_budget/") for key in changed)


def test_month_over_the_write_cap_is_refused(source, bucket, monkeypatch):
    now = dt.datetime(2026, 12, 14, tzinfo=dt.timezone.utc)
    bucket.objects["_budget/2026-12.json"] = json.dumps({"class_a": remote.CLASS_A_CAP_PER_MONTH - 5, "class_b": 0}).encode()
    with pytest.raises(remote.BudgetExceeded, match="Class A"):
        remote.publish(bucket, FakeReader(bucket), source, "slaskie", now=now)
    assert not bucket.versions()


def test_ledger_counts_operations_even_when_publication_fails(source, bucket):
    now = dt.datetime(2026, 12, 14, tzinfo=dt.timezone.utc)
    bucket.class_a = 7
    with pytest.raises(InterruptedError):
        remote.publish(bucket, FakeReader(bucket), source, "slaskie", interrupt_after=1, now=now)
    assert json.loads(bucket.objects["_budget/2026-12.json"])["class_a"] == 9
    assert remote.read_ledger(bucket, dt.datetime(2027, 1, 1, tzinfo=dt.timezone.utc))["class_a"] == 0


def test_ledger_counts_public_verification_reads(source, bucket):
    now = dt.datetime(2026, 12, 14, tzinfo=dt.timezone.utc)
    reader = FakeReader(bucket)
    remote.publish(bucket, reader, source, "slaskie", now=now)
    assert json.loads(bucket.objects["_budget/2026-12.json"])["class_b"] == reader.requests > 0


def test_free_tier_caps_leave_headroom():
    assert remote.ACCOUNT_STORAGE_CAP_BYTES <= 0.8 * remote.FREE_STORAGE_BYTES
    assert remote.ACCOUNT_CLASS_A_CAP_PER_MONTH <= remote.FREE_CLASS_A_PER_MONTH // 2
