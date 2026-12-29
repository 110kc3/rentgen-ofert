"use strict";

(() => {
  const PLN = new Intl.NumberFormat("pl-PL");
  const NEWS_LIMIT = 3;
  const TOWN_WAIT_MS = 2500;
  const SMALL_WORDS = new Set(["i", "nad", "pod", "przy", "w", "we", "z", "ze"]);
  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const foldTown = (value) => String(value || "").replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

  const regions = [...document.querySelectorAll(".region-row")]
    .map((row) => ({ slug: row.dataset.region, label: row.dataset.label }));
  let towns = [];
  let townsRequest = null;

  function pluralPl(count, one, few, many) {
    if (count === 1) return one;
    const lastDigit = count % 10, lastTwo = count % 100;
    return lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
  }

  function titleCase(name) {
    if (name !== name.toLocaleUpperCase("pl")) return name;
    return name.toLocaleLowerCase("pl").split(" ").map((word, index) => (index && SMALL_WORDS.has(word) ? word
      : word.replace(/(^|-)(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase("pl")))).join(" ");
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function townsOf(entry) {
    const { data } = await RentgenStorage.resolve(entry, document.baseURI);
    const statistics = await fetchJson(`${data}/rcnstats.json`);
    return Object.values(statistics.towns || {}).map((town) => titleCase(town.name || ""))
      .filter(Boolean).map((name) => ({ name, key: foldTown(name), region: entry.slug }));
  }

  async function loadTowns() {
    const catalog = await fetchJson("data/regions.json");
    const published = (catalog.regions || []).filter((entry) => regions.some((region) => region.slug === entry.slug));
    const loaded = await Promise.allSettled(published.map(townsOf));
    towns = loaded.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    showTownOptions();
    if (loaded.some((result) => result.status === "rejected")) townsRequest = null;
  }

  function requestTowns() {
    if (!townsRequest) townsRequest = loadTowns().catch(() => { townsRequest = null; });
    return townsRequest;
  }

  const regionLabel = (slug) => (regions.find((region) => region.slug === slug) || { label: slug }).label;
  const optionText = (town) => (towns.filter((other) => other.key === town.key).length > 1
    ? `${town.name}, ${regionLabel(town.region)}` : town.name);

  function showTownOptions() {
    const sorted = [...towns].sort((a, b) => a.name.localeCompare(b.name, "pl"));
    $("#town-options").replaceChildren(...sorted.map((town) => {
      const option = document.createElement("option");
      option.value = optionText(town);
      if (option.value === town.name) option.label = `${town.name}, ${regionLabel(town.region)}`;
      return option;
    }));
  }

  function findTown(text) {
    const exact = towns.find((town) => foldTown(optionText(town)) === foldTown(text));
    const sameName = towns.filter((town) => town.key === foldTown(text));
    return sameName.find((town) => town.region === $("#start-region").value) || exact || sameName[0] || null;
  }

  function linkIn(text) {
    const link = RentgenLookup.extractUrl(text);
    if (link) return link;
    const bare = text.trim();
    return /^(?:[\w-]+\.)+(?:pl|com)\/\S+$/i.test(bare) ? `https://${bare}` : null;
  }

  function priceFrom(text) {
    const compact = text.toLocaleLowerCase("pl").replace(/\s/g, "");
    const short = compact.match(/^(\d+(?:[.,]\d+)?)(tys|k|mln)/);
    if (short) return Math.round(Number(short[1].replace(",", ".")) * (short[2] === "mln" ? 1e6 : 1e3));
    const digits = compact.replace(/(?:[.,]\d{1,2})?(?:zł)?$/, "").replace(/\D/g, "");
    return digits ? Number(digits) : null;
  }

  function filterFor(text, town) {
    const price = priceFrom($("#start-price").value);
    return {
      type: $("#start-type").value,
      ...(town ? { localities: [town.name] } : text ? { q: text } : {}),
      ...(price ? { maxPrice: String(price) } : {}),
    };
  }

  function openRegion(slug, filter) {
    const target = new URL(`region/${slug}/`, document.baseURI);
    target.searchParams.set("f", JSON.stringify(filter));
    location.href = target.href;
  }

  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  async function start(event) {
    event.preventDefault();
    const text = $("#start-text").value.trim();
    const link = linkIn(text);
    if (link) {
      location.href = `sprawdz.html?u=${encodeURIComponent(link)}`;
      return;
    }
    if (!regions.length) {
      $("#start-message").textContent = "Nie mamy teraz żadnych ofert do pokazania. Możesz wkleić link do ogłoszenia.";
      return;
    }
    if (text) {
      $("#start-message").textContent = "Szukamy miejscowości…";
      await Promise.race([requestTowns(), wait(TOWN_WAIT_MS)]);
      $("#start-message").textContent = "";
    }
    const town = text ? findTown(text) : null;
    openRegion(town ? town.region : $("#start-region").value, filterFor(text, town));
  }

  function followText() {
    const text = $("#start-text").value;
    const link = Boolean(linkIn(text));
    ["#start-region", "#start-type", "#start-price"].forEach((selector) => { $(selector).disabled = link; });
    $("#start-submit").textContent = link ? "Sprawdź link" : "Pokaż oferty";
    const town = !link && text.trim() ? findTown(text) : null;
    if (town) $("#start-region").value = town.region;
  }

  function wireForm() {
    $("#start-region").replaceChildren(...regions.map((region) => {
      const option = document.createElement("option");
      option.value = region.slug;
      option.textContent = region.label;
      return option;
    }));
    $("#start-text").addEventListener("focus", requestTowns);
    $("#start-text").addEventListener("input", followText);
    $("#start-form").addEventListener("submit", start);
    window.addEventListener("pageshow", followText);
  }

  function newsRow({ item, changes, current }) {
    const price = current && current.p != null ? current.p : item.price;
    const town = item.town ?? current?.town, area = item.area ?? current?.area;
    const place = [town, area != null ? `${PLN.format(area)} m²` : null].filter(Boolean).join(", ");
    const details = [price != null ? `${PLN.format(price)} zł` : null, place].filter(Boolean).join(" · ");
    return `<li><a href="${escapeHtml(current ? current.href : "zapisane.html")}">
      <mark>${escapeHtml(changes[0].text)}</mark>
      <span class="news-title">${escapeHtml(item.title || current?.title || "Ogłoszenie z portalu")}</span>
      <span class="news-details">${escapeHtml(details)}</span></a></li>`;
  }

  function newsHeading(changed, total) {
    const saved = `${PLN.format(total)} ${pluralPl(total, "zapisaną ofertę", "zapisane oferty", "zapisanych ofert")}`;
    if (!changed) return `<p>Masz ${saved}. Nic się nie zmieniło od ostatniego przejrzenia.</p>`;
    return `<h2>Od ostatniej wizyty</h2>`;
  }

  function showNews(results) {
    const changed = results.filter((result) => result.changes.length);
    const more = changed.length > NEWS_LIMIT ? `Wszystkie zmiany (${changed.length})` : "Otwórz zapisane";
    $("#home-news").classList.toggle("has-news", changed.length > 0);
    $("#home-news").innerHTML = `${newsHeading(changed.length, results.length)}
      ${changed.length ? `<ul class="news-list">${changed.slice(0, NEWS_LIMIT).map(newsRow).join("")}</ul>` : ""}
      <a class="button-quiet" href="zapisane.html">${more}</a>`;
  }

  async function checkSaved() {
    const saved = RentgenSaved.list();
    const news = $("#home-news");
    news.hidden = !saved.length;
    if (!saved.length) return;
    news.innerHTML = '<p>Sprawdzamy, co się zmieniło w zapisanych ofertach…</p><a class="button-quiet" href="zapisane.html">Otwórz zapisane</a>';
    try {
      showNews(await RentgenSaved.refresh({ base: document.baseURI }));
    } catch (error) {
      news.innerHTML = '<p>Nie udało się sprawdzić zmian w zapisanych ofertach.</p><button type="button" class="button-quiet" id="news-retry">Spróbuj ponownie</button><a class="button-quiet" href="zapisane.html">Otwórz zapisane</a>';
      $("#news-retry").addEventListener("click", checkSaved);
    }
  }

  wireForm();
  checkSaved();
  RentgenSaved.onChange(({ external }) => { if (external) checkSaved(); });
})();
