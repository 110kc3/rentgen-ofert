import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlparse

from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip("/") + "/"
EXPECTED_PICKS = dict(pair.split("=") for pair in sys.argv[2:])
REGION = BASE + "region/slaskie/"
SYNC_HOST = "rentgen-sync.110kc3.workers.dev"
CARD = "#grid .card[data-href]"
PHONE = {"width": 390, "height": 844}
DESKTOP = {"width": 1366, "height": 850}


class MemorySyncServer:
    def __init__(self):
        self.lists = {}

    def handle(self, route):
        request = route.request
        list_id = urlparse(request.url).path.rsplit("/", 1)[-1]
        saved = self.lists.get(list_id)
        status, body = 404, {"error": 404}
        if request.method == "GET" and saved:
            status, body = 200, saved
        if request.method == "PUT":
            update = json.loads(request.post_data)
            version = saved["version"] if saved else 0
            if update["base"] != version:
                status, body = (409, saved) if saved else (404, body)
            else:
                self.lists[list_id] = {"version": version + 1, "data": update["data"]}
                status, body = 200, {"version": version + 1}
        if request.method == "DELETE":
            self.lists.pop(list_id, None)
            status, body = 204, None
        route.fulfill(status=status, headers={"Access-Control-Allow-Origin": "*"},
                      content_type="application/json", body=json.dumps(body) if body else "")


class Buyer:
    def __init__(self, browser, viewport, server=None, storage_blocked=False, **options):
        self.errors = []
        self.requests = []
        self.context = browser.new_context(viewport=viewport, **options)
        self.context.route(re.compile(r"^https?://(?!localhost|127\.0\.0\.1)"), self.answer_external)
        self.server = server
        if storage_blocked:
            self.context.add_init_script(
                "Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked','SecurityError')}})")
        self.context.add_init_script("window.opened=[];window.open=(...a)=>{window.opened.push(a);return null}")
        self.page = self.context.new_page()
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.on("request", lambda request: self.requests.append(request.url))

    def answer_external(self, route):
        if self.server and urlparse(route.request.url).hostname == SYNC_HOST:
            self.server.handle(route)
        else:
            route.abort()

    def open(self, url, wait=CARD):
        self.page.goto(url)
        if wait:
            self.page.wait_for_selector(wait, timeout=12000)
        return self.page

    def close(self):
        assert not self.errors, self.errors
        self.context.close()


def region_url(filters=None, **query):
    parameters = {**query, **({"f": json.dumps(filters)} if filters else {})}
    return REGION + ("?" + "&".join(f"{name}={quote(value)}" for name, value in parameters.items()) if parameters else "")


def check_phone_first_screen(browser):
    buyer = Buyer(browser, PHONE)
    page = buyer.open(REGION)
    tops = page.eval_on_selector_all(CARD, "cards=>cards.map(c=>c.getBoundingClientRect().top)")
    assert tops[0] <= 260, tops[0]
    assert sum(top < 760 for top in tops) >= 3, tops[:5]
    small = page.evaluate("""() => [...document.querySelectorAll('button,select,input,.tabs a')].filter(e => {
      const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.height < 43.5 && e.checkVisibility();
    }).map(e => e.id || e.className || e.textContent)""")
    assert not small, small
    unnamed = page.evaluate("""() => [...document.querySelectorAll('input,select')].filter(e =>
      !e.labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')).map(e => e.id)""")
    assert not unnamed, unnamed
    assert page.locator("img:not([alt])").count() == 0
    page.set_viewport_size({"width": 360, "height": 740})
    for path in ("", "region/slaskie/", "zapisane.html", "sprawdz.html", "region/slaskie/stats/", "kw.html"):
        buyer.open(BASE + path, wait="h1")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), path
    buyer.close()


def check_search_and_offer(browser):
    buyer = Buyer(browser, DESKTOP)
    page = buyer.open(region_url({"type": "flat", "localities": ["Katowice"], "maxPrice": "500000", "minRooms": "2"}))
    results, ads = [int(re.sub(r"\D", "", part)) for part in re.findall(r"[\d\s\u00a0]+(?= wynik| ogłosze)", page.inner_text("#count"))]
    assert 0 < results < ads, (results, ads)
    page.locator(CARD).nth(8).scroll_into_view_if_needed()
    scroll = page.evaluate("scrollY")
    page.locator(f"{CARD} .card-link").nth(8).click()
    page.wait_for_selector("#offer[open] .offer")
    assert "o=" in page.url and page.evaluate("window.opened.length") == 0
    shared = page.url
    page.go_back()
    page.wait_for_selector("#offer:not([open])", state="attached")
    assert abs(page.evaluate("scrollY") - scroll) < 5
    link = page.locator(f"{CARD} .card-link").nth(2)
    link.focus()
    page.keyboard.press("Enter")
    page.wait_for_selector("#offer[open] .offer")
    page.keyboard.press("Escape")
    page.wait_for_selector("#offer:not([open])", state="attached")
    assert link.evaluate("e => e === document.activeElement")
    buyer.open(shared, wait="#offer[open] .offer")
    archived = page.evaluate("loadArchive().then(() => state.archive.find(l => l.detail_key).detail_key)")
    buyer.open(region_url(a=archived), wait="#offer[open] .offer")
    buyer.close()


def check_ranking(browser):
    buyer = Buyer(browser, DESKTOP)
    for region, expected in EXPECTED_PICKS.items():
        page = buyer.open(f"{BASE}region/{region}/")
        page.evaluate("""() => { window.longest = 0; new PerformanceObserver(list => list.getEntries()
          .forEach(e => { window.longest = Math.max(window.longest, e.duration); })).observe({type: 'longtask'}); }""")
        picks = page.evaluate("state.worth.rank().then(r => ({n: r.length, warned: r.filter(x => state.worth.warnings(x.lead).length).length}))")
        assert picks == {"n": int(expected), "warned": 0}, (region, picks)
        assert page.evaluate("window.longest") < 300, page.evaluate("window.longest")
    if EXPECTED_PICKS:
        page.get_by_text("Warto sprawdzić", exact=True).first.click()
        page.wait_for_selector(CARD)
        assert "taniej niż" in page.locator(CARD).first.inner_text()
    page = buyer.open(region_url({"sort": "discount"}))
    page.wait_for_function("document.querySelectorAll('#grid .card[data-href]').length >= 60")
    cuts = page.evaluate("view.slice(0, 60).map(l => RentgenWorth.cleanCut(l)?.pct ?? 0)")
    assert max(cuts) <= 25.01 and min(cuts) > 0, (min(cuts), max(cuts))
    buyer.close()


def edit_seen(page, changes):
    page.evaluate("""changes => { const store = JSON.parse(localStorage['rentgen.saved.v1']);
      store.items.forEach((item, i) => Object.assign(item, changes[i] || {}));
      localStorage['rentgen.saved.v1'] = JSON.stringify(store); }""", changes)


def check_saved_changes(browser):
    buyer = Buyer(browser, PHONE)
    page = buyer.open(region_url({"type": "flat", "localities": ["Gliwice"]}))
    for position in (0, 1, 2):
        page.locator(f"{CARD} .save-btn").nth(position).click()
    page.wait_for_function("document.querySelector('[data-saved-count]').textContent === '3'")
    price = page.evaluate("JSON.parse(localStorage['rentgen.saved.v1']).items[0].price")
    edit_seen(page, [{"seen": {"p": price + 15000, "gone": False, "sold": False, "rl": 0}},
                     {"seen": {"p": None, "gone": True, "sold": False, "rl": 0}},
                     {"url": "https://www.otodom.pl/pl/oferta/x-IDzzzz9"}])
    for _ in range(2):
        buyer.open(BASE + "zapisane.html", wait=".item-changes")
        text = page.inner_text("#saved-list").replace("\u00a0", " ")
        for expected in ("Cena spadła o 15 000 zł", "Wystawione ponownie", "Nie widzimy tej oferty"):
            assert expected in text, (expected, text)
    page.click("#acknowledge-all")
    buyer.open(BASE + "zapisane.html", wait="#saved-list article, #saved-list li")
    page.wait_for_timeout(800)
    assert "Cena spadła" not in page.inner_text("#saved-list")
    buyer.close()


def check_link_lookup_save(browser):
    buyer = Buyer(browser, PHONE)
    page = buyer.open(REGION)
    ad = page.evaluate("state.all.find(l => RentgenLookup.portalKey(l.url)).url")
    buyer.open(BASE, wait="h1")
    page.locator("main form input").first.fill(ad)
    page.locator("main form button").first.click()
    page.wait_for_url("**/sprawdz.html?u=*")
    page.get_by_role("button", name="Zapisz").first.click()
    page.reload()
    page.wait_for_function("document.querySelector('[data-saved-count]').textContent === '1'")
    buyer.close()


def check_storage_failures(browser):
    blocked = Buyer(browser, PHONE, storage_blocked=True)
    for path, wait in (("", "h1"), ("region/slaskie/", CARD), ("zapisane.html", "h1"), ("sprawdz.html", "h1")):
        blocked.open(BASE + path, wait=wait)
        blocked.page.wait_for_timeout(300)
    blocked.close()
    corrupt = Buyer(browser, PHONE)
    corrupt.context.add_init_script("for (const k of ['rentgen.saved.v1','rentgen.searches.v1','rentgen.sync.v1','rentgen.filters.v2.slaskie']) localStorage[k]='{broken'")
    for path, wait in (("", "h1"), ("region/slaskie/", CARD), ("zapisane.html", "h1")):
        corrupt.open(BASE + path, wait=wait)
        corrupt.page.wait_for_timeout(300)
    corrupt.close()


def wait_for_saved(page, count):
    page.wait_for_function("n => JSON.parse(localStorage['rentgen.saved.v1'] || '{\"items\":[]}').items.length === n", arg=count, timeout=10000)


def check_sync(browser):
    server = MemorySyncServer()
    phone = Buyer(browser, PHONE, server)
    page = phone.open(region_url({"type": "flat", "localities": ["Zabrze"]}))
    page.locator(f"{CARD} .save-btn").nth(0).click()
    assert not any(SYNC_HOST in url for url in phone.requests), "sync must stay silent until it is enabled"
    phone.open(BASE + "zapisane.html", wait='[data-sync="create"]')
    page.click('[data-sync="create"]')
    page.wait_for_selector('[data-sync="copy"]')
    secret = page.evaluate("JSON.parse(localStorage['rentgen.sync.v1']).secret")

    laptop = Buyer(browser, DESKTOP, server)
    other = laptop.open(region_url({"type": "flat", "localities": ["Bytom"]}))
    other.locator(f"{CARD} .save-btn").nth(0).click()
    laptop.open(f"{BASE}zapisane.html#sync={secret}", wait='[data-sync="join"]')
    assert secret not in other.url
    assert len(server.lists) == 1 and list(server.lists.values())[0]["version"] == 1, "joining needs consent"
    other.click('[data-sync="join"]')
    wait_for_saved(other, 2)
    page.reload()
    wait_for_saved(page, 2)

    page.locator("textarea").first.fill("zadzwonić w piątek")
    other.wait_for_timeout(200)
    page.wait_for_function("document.querySelector('#sync-status').textContent.startsWith('Zsynchronizowano')")
    page.wait_for_timeout(4000)
    other.reload()
    other.wait_for_function("[...document.querySelectorAll('textarea')].some(t => t.value === 'zadzwonić w piątek')")
    laptop.open(region_url({"type": "flat", "localities": ["Bytom"]}))
    other.locator(f"{CARD} .save-btn").nth(0).click()
    wait_for_saved(other, 1)
    other.wait_for_timeout(3000)
    page.reload()
    wait_for_saved(page, 1)

    page.on("dialog", lambda dialog: dialog.accept())
    page.click('[data-sync="remove"]')
    page.wait_for_selector('[data-sync="create"]')
    assert not server.lists
    wait_for_saved(page, 1)
    assert not any(secret in url for url in phone.requests + laptop.requests)
    phone.close()
    laptop.close()


CHECKS = [check_phone_first_screen, check_search_and_offer, check_ranking, check_saved_changes,
          check_link_lookup_save, check_storage_failures, check_sync]


def run_checks(checks):
    outcomes = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for check in checks:
            started = time.monotonic()
            try:
                check(browser)
                outcome = "ok"
            except Exception as error:
                outcome = f"FAILED {type(error).__name__}: {str(error)[:600]}"
            outcomes.append((check.__name__, outcome, round(time.monotonic() - started, 1)))
        browser.close()
    return outcomes


def main():
    with ThreadPoolExecutor(2) as pool:
        outcomes = [outcome for group in pool.map(run_checks, [CHECKS[0::2], CHECKS[1::2]]) for outcome in group]
    for name, outcome, seconds in outcomes:
        print(f"{name}: {outcome} ({seconds} s)")
    return any(outcome != "ok" for _, outcome, _ in outcomes)


if __name__ == "__main__":
    sys.exit(main())
