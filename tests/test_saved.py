import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
TABS = re.compile(r'<nav class="tabs" aria-label="Główna">(.*?)</nav>', re.S)


def test_saved_offers_and_searches():
    result = subprocess.run(["node", "--test", "tests/saved.cjs"], cwd=ROOT,
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


def test_navigation_is_identical_on_every_static_page():
    menus = set()
    for page in ("index.html", "zapisane.html", "sprawdz.html", "kw.html", "404.html"):
        html = (ROOT / "site" / page).read_text(encoding="utf-8")
        menus.add(TABS.search(html)[1].replace(' aria-current="page"', ""))
        assert "styles.css?v=100" in html
    assert len(menus) == 1


def test_register_page_keeps_its_isolation_policy():
    html = (ROOT / "site/kw.html").read_text(encoding="utf-8")
    assert "default-src 'none'; script-src 'self'" in html
    assert "connect-src 'none'" in html
    assert re.findall(r'<script[^>]*src="([^"?]+)', html) == ["kw.js"]
