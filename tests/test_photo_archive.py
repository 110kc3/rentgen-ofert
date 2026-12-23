"""Private photo archive: candidate choice, thumbnail size, budget share and cache safety."""
import datetime as dt
import gzip
import io
import json

import pytest
import urllib3
from PIL import Image

from scraper.payload import pack_rows, shard_of
from scripts import photo_archive as photos
from scripts import remote_storage as remote
from scripts import region_storage
from test_remote_storage import FakeBucket

NOW = dt.datetime(2026, 12, 15, tzinfo=dt.timezone.utc)


def _jpeg(width=1200, height=900, colour=(120, 90, 60)):
    output = io.BytesIO()
    image = Image.new("RGB", (width, height), colour)
    for x in range(0, width, 40):
        for y in range(height):
            image.putpixel((x, y), (250, 250, 250))
    image.save(output, "JPEG", quality=90)
    return output.getvalue()


class FakeResponse:
    def __init__(self, body):
        self.raw = io.BytesIO(body)
        self.raw.read = lambda size, decode_content=True, _read=self.raw.read: _read(size)

    def raise_for_status(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeSession:
    def __init__(self, images):
        self.images = images
        self.headers = {}
        self.requested = []

    def get(self, url, **kwargs):
        self.requested.append(url)
        if url not in self.images:
            raise OSError("not found")
        return FakeResponse(self.images[url])


@pytest.fixture
def data_dir(tmp_path):
    root = tmp_path / "slaskie"
    (root / "d").mkdir(parents=True)
    listings = [
        {"url": "https://a/1", "image": "https://img/1.jpg"},
        {"url": "https://a/2", "image": "https://s.st-nieruchomosci-online.pl/no/gfx/no-photo.jpg"},
        {"url": "https://a/3"},
        {"url": "https://a/4", "image": "https://img/4.jpg"},
    ]
    (root / "index.json").write_text(json.dumps(pack_rows(listings)))
    (root / "manifest.json").write_text(json.dumps({"schema": 3, "shards": 4}))
    details = {}
    details.setdefault(shard_of("https://a/2", 4), {})["https://a/2"] = {"photo_urls": ["https://img/2.jpg"]}
    for number in range(4):
        (root / "d" / f"{number:02d}.json").write_text(json.dumps(details.get(number, {})))
    return root


def test_candidates_skip_placeholders_and_fall_back_to_gallery(data_dir):
    assert photos.candidates(data_dir) == {"https://a/1": "https://img/1.jpg",
                                           "https://a/2": "https://img/2.jpg",
                                           "https://a/4": "https://img/4.jpg"}


def test_thumbnail_fits_the_box_and_stays_small():
    small = photos.thumbnail(_jpeg())
    with Image.open(io.BytesIO(small)) as image:
        assert image.format == "WEBP"
        assert max(image.size) == 200 and image.size[0] <= 200 and image.size[1] <= 200
        assert not image.info.get("exif")
    assert len(small) < 15_000


def test_otodom_images_are_requested_smaller():
    url = "https://ireland.apollo.olxcdn.com:443/v1/files/abc-PL/image;s=1448x1086"
    assert photos.smaller_source(url).endswith(";s=400x300")
    assert photos.smaller_source("https://img/1.jpg") == "https://img/1.jpg"


def test_run_archives_new_listings_privately_and_records_budget(data_dir, tmp_path):
    bucket = FakeBucket()
    session = FakeSession({"https://img/1.jpg": _jpeg(), "https://img/2.jpg": _jpeg(colour=(10, 200, 10))})
    cache_file = tmp_path / "cache/photos_slaskie.json.gz"
    report = photos.run(bucket, data_dir, cache_file, "slaskie", session=session, now=NOW, log=lambda line: None)
    cache = json.loads(gzip.decompress(cache_file.read_bytes()))
    assert set(cache) == {"https://a/1", "https://a/2"}
    assert report["archived"] == 2 and report["failed"] == 1
    entry = cache["https://a/1"]
    assert len(entry["h"]) == 64 and entry["src"] == "https://img/1.jpg"
    key = photos.thumbnail_key("slaskie", entry["t"])
    assert bucket.objects[key][:4] == b"RIFF"
    assert ("private" in dict(bucket.puts)[key])
    usage = json.loads(bucket.objects[photos.USAGE_KEY])
    assert usage["slaskie"] == sum(item["b"] for item in cache.values())
    assert json.loads(bucket.objects["_budget/2026-12.json"])["class_a"] >= 2

    session.requested.clear()
    again = photos.run(bucket, data_dir, cache_file, "slaskie", session=session, now=NOW, log=lambda line: None)
    assert session.requested == ["https://img/4.jpg"]
    assert again["pending"] == 1


def test_photo_share_of_the_free_tier_caps_the_run(data_dir, tmp_path):
    bucket = FakeBucket()
    bucket.objects["_budget/2026-12.json"] = json.dumps(
        {"class_a": remote.PHOTO_CLASS_A_CAP_PER_MONTH - 10, "class_b": 0}).encode()
    session = FakeSession({"https://img/1.jpg": _jpeg()})
    report = photos.run(bucket, data_dir, tmp_path / "c.json.gz", "slaskie", session=session, now=NOW,
                        log=lambda line: None)
    assert report["allowed"] == 0 and session.requested == []

    bucket = FakeBucket()
    bucket.objects[photos.USAGE_KEY] = json.dumps({"opolskie": remote.PHOTO_STORAGE_CAP_BYTES}).encode()
    report = photos.run(bucket, data_dir, tmp_path / "d.json.gz", "slaskie", session=session, now=NOW,
                        log=lambda line: None)
    assert report["allowed"] == 0


def test_deadline_stops_new_downloads_but_keeps_the_cache(data_dir, tmp_path):
    bucket = FakeBucket()
    session = FakeSession({"https://img/1.jpg": _jpeg()})
    report = photos.run(bucket, data_dir, tmp_path / "c.json.gz", "slaskie", session=session, now=NOW,
                        deadline_minutes=-1, log=lambda line: None)
    assert report["skipped_at_deadline"] == 3 and session.requested == []
    assert (tmp_path / "c.json.gz").exists()


def test_account_caps_stay_inside_the_free_tier():
    assert remote.STORAGE_CAP_BYTES + remote.PHOTO_STORAGE_CAP_BYTES <= 0.8 * remote.FREE_STORAGE_BYTES
    assert remote.CLASS_A_CAP_PER_MONTH + remote.PHOTO_CLASS_A_CAP_PER_MONTH <= remote.FREE_CLASS_A_PER_MONTH // 2


def test_photo_index_travels_with_its_region_only():
    assert "cache/photos_slaskie.json.gz" in {p.as_posix() for p in region_storage.allowed_index_paths("slaskie")}
    assert "cache/photos_opolskie.json.gz" not in {p.as_posix() for p in region_storage.allowed_index_paths("slaskie")}


def test_fetch_checks_the_thumbnail_hash(data_dir, tmp_path):
    bucket = FakeBucket()
    session = FakeSession({"https://img/1.jpg": _jpeg()})
    cache_file = tmp_path / "c.json.gz"
    photos.run(bucket, data_dir, cache_file, "slaskie", session=session, now=NOW, log=lambda line: None)
    result = photos.fetch(bucket, "slaskie", cache_file, "https://a/1", tmp_path / "out.webp")
    assert (tmp_path / "out.webp").read_bytes()[:4] == b"RIFF" and result["src"] == "https://img/1.jpg"
    key = photos.thumbnail_key("slaskie", result["t"])
    bucket.objects[key] = b"damaged"
    with pytest.raises(ValueError, match="damaged"):
        photos.fetch(bucket, "slaskie", cache_file, "https://a/1", tmp_path / "out.webp")


@pytest.mark.parametrize("error", [urllib3.exceptions.ProtocolError("connection broken"),
                                   urllib3.exceptions.DecodeError("bad gzip")])
def test_broken_photo_body_does_not_stop_the_run(data_dir, tmp_path, error):
    class BrokenBody(FakeResponse):
        def __init__(self):
            super().__init__(b"")
            self.raw.read = self.fail

        def fail(self, size, decode_content=True):
            raise error

    class PartlyBrokenSession(FakeSession):
        def get(self, url, **kwargs):
            return BrokenBody() if url == "https://img/1.jpg" else super().get(url, **kwargs)

    session = PartlyBrokenSession({"https://img/2.jpg": _jpeg(), "https://img/4.jpg": _jpeg()})
    report = photos.run(FakeBucket(), data_dir, tmp_path / "c.json.gz", "slaskie", session=session, now=NOW,
                        log=lambda line: None)
    assert report["failed"] == 1 and report["archived"] == 2
