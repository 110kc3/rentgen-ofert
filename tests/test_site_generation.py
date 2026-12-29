"""National picker and regional page generation from two fixture datasets."""
import json
import os
import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]

def _copy(root, relative):
    source = ROOT / relative
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)

def _meta(count, updated, health):
    return {
        "updated": updated,
        "count": count,
        "by_source": {"otodom": count, "olx": 0},
        "by_type": {"flat": count - 2, "house": 2},
        "relisted": 3,
        "archive": 4,
        "health": health,
        "rcn": {"records": 20, "matched": 5},
        "rcn_stats": {"towns": 2},
    }

def _dataset(root, slug, count, updated, health):
    directory = root / "site" / "data" / slug
    directory.mkdir(parents=True)
    (directory / "meta.json").write_text(
        json.dumps(_meta(count, updated, health)), encoding="utf-8")
    (directory / "manifest.json").write_text(
        json.dumps({"shards": 2}), encoding="utf-8")
    (directory / "index.json").write_text("[]", encoding="utf-8")
    (directory / "stats.json").write_text("{}", encoding="utf-8")
    (directory / "rcnstats.json").write_text("{}", encoding="utf-8")
    (directory / "archive.json").write_text("[]", encoding="utf-8")
    shard_dir = directory / "d"
    shard_dir.mkdir()
    (shard_dir / "00.json").write_text("{}", encoding="utf-8")
    (shard_dir / "01.json").write_text("{}", encoding="utf-8")

def _set_enabled(root, slug, enabled):
    path = root / "site" / "regions.json"
    document = json.loads(path.read_text(encoding="utf-8"))
    next(region for region in document["regions"]
         if region["slug"] == slug)["enabled"] = enabled
    path.write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

def _run(root):
    env = os.environ.copy()
    env["RENTGEN_ROOT"] = str(root)
    subprocess.run(["node", str(ROOT / "scripts/update-summary.mjs")],
                   cwd=ROOT, env=env, check=True,
                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

def test_optional_storage_configuration_reaches_both_page_readers(tmp_path):
    for relative in (
        "site/regions.json", "site/index.html",
        "scripts/templates/listings.html", "scripts/templates/stats.html",
    ):
        _copy(tmp_path, relative)
    _dataset(tmp_path, "slaskie", 20, "2026-10-19T12:00:00Z", "partial")
    path = tmp_path / "site/regions.json"
    catalog = json.loads(path.read_text())
    config = {"pointer_url": "https://objects.example/slaskie/current.json"}
    next(region for region in catalog["regions"] if region["slug"] == "slaskie")["storage"] = config
    path.write_text(json.dumps(catalog))
    _run(tmp_path)
    derivative = json.loads((tmp_path / "site/data/regions.json").read_text())
    assert next(region for region in derivative["regions"] if region["slug"] == "slaskie")["storage"] == config
    assert all("storage" not in region for region in derivative["regions"] if region["slug"] != "slaskie")
    for page, app in [("index.html", "app.js"), ("stats/index.html", "stats.js")]:
        html = (tmp_path / "site/region/slaskie" / page).read_text()
        assert html.index('src="storage.js?') < html.index(f'src="{app}?')

def test_generates_picker_catalog_stable_pages_and_discovery(tmp_path):
    for relative in (
        "site/regions.json", "site/index.html",
        "scripts/templates/listings.html", "scripts/templates/stats.html",
    ):
        _copy(tmp_path, relative)
    _set_enabled(tmp_path, "malopolskie", True)
    _dataset(tmp_path, "slaskie", 30761, "2026-08-26T22:11:02+00:00", "partial")
    _dataset(tmp_path, "malopolskie", 1200, "2026-08-25T10:00:00+00:00", "healthy")

    _run(tmp_path)

    derived = json.loads(
        (tmp_path / "site/data/regions.json").read_text(encoding="utf-8"))
    assert len(derived["regions"]) == 16
    by_slug = {entry["slug"]: entry for entry in derived["regions"]}
    assert by_slug["slaskie"]["data"]["count"] == 30761
    assert by_slug["slaskie"]["data"]["health"] == "partial"
    assert by_slug["slaskie"]["data"]["bytes"] > 0
    assert by_slug["malopolskie"]["published"] is True
    assert by_slug["opolskie"]["published"] is False

    picker = (tmp_path / "site/index.html").read_text(encoding="utf-8")
    assert "30 761 ofert" in picker
    assert 'href="region/slaskie/"' in picker
    assert 'href="region/malopolskie/"' in picker
    assert 'data-region="slaskie" data-label="woj. śląskie"' in picker
    assert picker.index('data-region="slaskie"') < picker.index('data-region="malopolskie"')
    assert "dane z 26 sierpnia" in picker
    assert "Województwa bez ofert (14)" in picker
    assert 'data-region="opolskie"' not in picker
    assert "armonogram" not in picker
    assert " MB" not in picker
    assert 'href="zapisane.html"' in picker
    assert 'current.searchParams.has("f")' in picker
    assert 'legacyDefault ? "slaskie"' in picker
    assert 'href="kw.html"' in picker
    assert 'href="kw.html"' in (tmp_path / "site/region/slaskie/index.html").read_text(encoding="utf-8")
    assert 'href="sprawdz.html"' in picker
    assert 'href="sprawdz.html"' in (tmp_path / "site/region/slaskie/index.html").read_text(encoding="utf-8")
    regional_page = (tmp_path / "site/region/slaskie/index.html").read_text(encoding="utf-8")
    assert 'id="kw-only"' in regional_page
    assert regional_page.index('src="kw.js') < regional_page.index('src="kw-links.js') < regional_page.index('src="app.js')
    assert regional_page.index('src="payload.js') < regional_page.index('src="app.js')

    listing = (tmp_path / "site/region/slaskie/index.html").read_text(
        encoding="utf-8")
    assert '<base href="../../">' in listing
    assert '<link rel="canonical" href="https://110kc3.github.io/rentgen-ofert/region/slaskie/">' in listing
    assert '"@type":"Dataset"' in listing
    assert "data/slaskie/meta.json" in listing
    assert "{{" not in listing
    assert listing.index('src="region-context.js') < listing.index('src="app.js')

    stats = (tmp_path / "site/region/malopolskie/stats/index.html").read_text(
        encoding="utf-8")
    assert '<base href="../../../">' in stats
    assert "/region/malopolskie/stats/" in stats
    assert "woj. małopolskie" in stats
    assert stats.index('src="region-context.js') < stats.index('src="stats.js')

    unpublished = (tmp_path / "site/region/opolskie/index.html").read_text(
        encoding="utf-8")
    assert '<meta name="robots" content="noindex">' in unpublished
    assert "dane nie zostały jeszcze opublikowane" in unpublished

    sitemap = (tmp_path / "site/sitemap.xml").read_text(encoding="utf-8")
    assert "/region/slaskie/" in sitemap
    assert "/sprawdz.html" in sitemap
    assert "/region/malopolskie/stats/" in sitemap
    assert "zapisane" not in sitemap
    assert "/region/opolskie/" not in sitemap
    llms = (tmp_path / "site/llms.txt").read_text(encoding="utf-8")
    assert "/data/regions.json" in llms
    assert "### woj. śląskie" in llms

    _set_enabled(tmp_path, "malopolskie", False)
    _run(tmp_path)
    sitemap = (tmp_path / "site/sitemap.xml").read_text(encoding="utf-8")
    assert "/region/slaskie/" in sitemap
    assert "/region/malopolskie/" not in sitemap
    placeholder = (tmp_path / "site/region/malopolskie/index.html").read_text(
        encoding="utf-8")
    assert "dane nie zostały jeszcze opublikowane" in placeholder
    assert not (tmp_path / "site/data/malopolskie").exists()
    assert (tmp_path / "site/data/slaskie/meta.json").exists()

    (tmp_path / "site/data/slaskie/index.json").unlink()
    with pytest.raises(subprocess.CalledProcessError):
        _run(tmp_path)
    (tmp_path / "site/data/slaskie/index.json").write_text("[]", encoding="utf-8")
    (tmp_path / "site/data/slaskie/rcnstats.json").unlink()
    with pytest.raises(subprocess.CalledProcessError):
        _run(tmp_path)

@pytest.mark.parametrize("slugs, expected", [
    ([], "Nie mamy teraz żadnych ofert"),
    (["slaskie", "malopolskie", "opolskie", "dolnoslaskie"], "Województwa bez ofert (12)"),
])
def test_home_text_fits_the_number_of_published_regions(tmp_path, slugs, expected):
    for relative in (
        "site/regions.json", "site/index.html",
        "scripts/templates/listings.html", "scripts/templates/stats.html",
    ):
        _copy(tmp_path, relative)
    for position, slug in enumerate(slugs):
        _set_enabled(tmp_path, slug, True)
        _dataset(tmp_path, slug, 21 + position, "2026-08-26T22:11:02+00:00", "partial")
    _run(tmp_path)
    picker = (tmp_path / "site/index.html").read_text(encoding="utf-8")
    assert picker.count('class="region-row"') == len(slugs)
    assert expected in picker
    if slugs:
        assert "21 ofert<" in picker and "22 oferty<" in picker


def test_rejects_every_data_directory_outside_the_catalog(tmp_path):
    for relative in (
        "site/regions.json", "site/index.html",
        "scripts/templates/listings.html", "scripts/templates/stats.html",
    ):
        _copy(tmp_path, relative)
    unknown = tmp_path / "site/data/not-a-region"
    unknown.mkdir(parents=True)
    (unknown / "orphan.json").write_text("{}", encoding="utf-8")

    with pytest.raises(subprocess.CalledProcessError):
        _run(tmp_path)

def test_rejects_nonempty_regional_tree_without_publication_marker(tmp_path):
    for relative in (
        "site/regions.json", "site/index.html",
        "scripts/templates/listings.html", "scripts/templates/stats.html",
    ):
        _copy(tmp_path, relative)
    _dataset(tmp_path, "slaskie", 100, "2026-08-27T00:00:00+00:00", "partial")
    (tmp_path / "site/data/slaskie/meta.json").unlink()

    with pytest.raises(subprocess.CalledProcessError):
        _run(tmp_path)

def test_compact_publication_requires_complete_archive_shards(tmp_path):
    for relative in ("site/regions.json", "site/index.html",
                     "scripts/templates/listings.html", "scripts/templates/stats.html"):
        _copy(tmp_path, relative)
    _dataset(tmp_path, "slaskie", 2, "2026-10-17T00:00:00Z", "partial")
    directory = tmp_path / "site/data/slaskie"
    (directory / "manifest.json").write_text(json.dumps({"schema": 3, "shards": 2,
                                                       "archive": {"count": 0, "shards": 2}}))
    (directory / "a").mkdir()
    for name in ["00.json", "01.json"]:
        (directory / "a" / name).write_text("{}")
    _run(tmp_path)
    discovery = (tmp_path / "site/llms.txt").read_text()
    assert "/a/00.json" in discovery and "column table" in discovery
    (directory / "a/01.json").unlink()
    with pytest.raises(subprocess.CalledProcessError) as exc:
        _run(tmp_path)
    assert "missing a shard 1" in exc.value.stderr
