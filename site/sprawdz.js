"use strict";

(() => {
  const PLN = new Intl.NumberFormat("pl-PL");
  const PCT = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });
  const TYPE = { flat: "Mieszkanie", house: "Dom" };
  const SOURCE = { otodom: "Otodom", olx: "OLX", gratka: "Gratka", morizon: "Morizon", "nieruchomosci-online": "Nieruchomości-online" };
  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (value) => (typeof value === "number" ? `${PLN.format(value)} zł` : "—");
  const deedRequests = new Map();
  const foldTown = (value) => String(value || "").replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
  const day = (value) => String(value || "").slice(0, 10);

  function regionLabel(manifest, slug) {
    const region = (manifest.regions || []).find((entry) => entry.slug === slug);
    return region ? region.label : slug;
  }

  function statusLine(entry) {
    const s = entry.s || {};
    if (entry.a && s.sd) return `Sprzedane według aktu notarialnego, zniknęło z portali ${escapeHtml(s.dl || "")}`;
    if (entry.a || entry.x) return `Zniknęło z portali ${escapeHtml(s.dl || "")}`;
    return "W ofercie";
  }

  function changeLine(summary) {
    const change = RentgenLookup.priceChange(summary);
    if (summary.p0 == null) return "—";
    if (!change) return "bez zmian";
    const direction = change.abs < 0 ? "niżej" : "wyżej";
    return `<span class="${change.abs < 0 ? "down" : "up"}">${direction} o ${PLN.format(Math.abs(change.abs))} zł (${PCT.format(Math.abs(change.pct))}%)</span>`;
  }

  const savedUrlOf = (entry, result) => (entry.a || !RentgenLookup.portalKey(entry.c) ? result.url : entry.c);

  function saveButton(url, index) {
    const saved = RentgenSaved.has(url);
    return `<button type="button" class="button save-offer" data-match="${index}" aria-pressed="${saved}">${saved ? "Zapisane" : "Zapisz"}</button>`;
  }

  function matchCard(entry, index, result) {
    const s = entry.s || {};
    const facts = [TYPE[s.ty], s.ar != null ? `${PLN.format(s.ar)} m²` : null,
      roomsText(s.rm), s.lc, regionLabel(result.manifest, entry.r)].filter(Boolean).join(" · ");
    const perMetre = s.p != null && s.ar ? `${PLN.format(Math.round(s.p / s.ar))} zł/m²` : "";
    const rows = [
      ["Status", statusLine(entry)],
      ["Na rynku od", escapeHtml(s.fs || "—")],
      ["Pierwsza zanotowana cena", s.p0 != null ? `${money(s.p0)}${s.p0d ? ` <span class="muted">(${escapeHtml(s.p0d)})</span>` : ""}` : "—"],
      ["Zmiana od tamtej pory", changeLine(s)],
      ...(s.pmax != null && s.pmax !== s.p && s.pmax !== s.p0 ? [["Najwyższa zanotowana", money(s.pmax)]] : []),
      ["Portale", escapeHtml((s.src || []).map((id) => SOURCE[id] || id).join(", ") || "—")],
    ];
    const lead = RentgenLookup.headline(entry);
    const leverage = RentgenLookup.leverage(entry);
    return `<article class="lookup-card">
      <div class="lookup-head">
        <div><p class="lookup-price">${s.p != null ? money(s.p) : "Cena nieznana"} <span>${perMetre}</span></p>
          <h2>${escapeHtml(s.ti || "Oferta")}</h2><p class="muted">${escapeHtml(facts)}</p></div>
        <div class="actions">${saveButton(savedUrlOf(entry, result), index)}
          <a class="button button-primary" href="${escapeHtml(entry.href)}">Zdjęcia i pełna historia</a></div>
      </div>
      <p class="save-status" role="status"></p>
      ${lead ? `<p class="lookup-lead">${escapeHtml(lead)}</p>` : ""}
      ${leverage ? `<p class="lookup-leverage">${escapeHtml(leverage)}</p>` : ""}
      <dl>${rows.map(([name, value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${value}</dd></div>`).join("")}</dl>
      <section class="deeds" data-deeds="${index}" aria-label="Ceny z aktów notarialnych"></section>
      <p class="hint">Ceny notujemy od pierwszej obserwacji. Wcześniejszych zmian nie znamy. „Na rynku od” to data z portalu albo nasza pierwsza obserwacja, jeśli jest wcześniejsza.</p>
    </article>`;
  }

  function roomsText(count) {
    if (count == null) return null;
    if (count === 1) return "1 pokój";
    return `${count} ${count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? "pokoje" : "pokoi"}`;
  }

  const areaBucket = (area) => (area < 40 ? "<40" : area < 60 ? "40-59" : area < 80 ? "60-79" : area < 120 ? "80-119" : "120+");
  const BUCKET_TEXT = { "<40": "do 40 m²", "40-59": "40–59 m²", "60-79": "60–79 m²", "80-119": "80–119 m²", "120+": "od 120 m²" };

  async function fetchJson(url) {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function deedStatistics(slug) {
    const catalog = await fetchJson("data/regions.json");
    const region = (catalog.regions || []).find((entry) => entry.slug === slug);
    const { data } = await RentgenStorage.resolve(region, document.baseURI);
    return { districts: region.districts || {}, statistics: await fetchJson(`${data}/rcnstats.json`) };
  }

  function requestDeedStatistics(slug) {
    if (!deedRequests.has(slug)) {
      const request = deedStatistics(slug);
      deedRequests.set(slug, request);
      request.catch(() => deedRequests.delete(slug));
    }
    return deedRequests.get(slug);
  }

  function deedPosition(perMetre, range) {
    if (perMetre < range.p25) return "Ta oferta jest poniżej tego zakresu.";
    if (perMetre > range.p75) return "Ta oferta jest powyżej tego zakresu.";
    return "Ta oferta mieści się w tym zakresie.";
  }

  function deedRange(summary, { districts, statistics }) {
    const townName = districts[summary.lc] || summary.lc;
    const town = (statistics.towns || {})[foldTown(townName)];
    const bucket = areaBucket(summary.ar);
    const range = town && town.flat && town.flat[bucket] && town.flat[bucket].w;
    if (!range) return "<p>Za mało aktów dla tej miejscowości i tego metrażu, żeby uczciwie porównać.</p>";
    const lastDeed = town.deeds && town.deeds.last;
    const stale = town.deeds && town.deeds.lag > (statistics.stale_days || 90);
    return `<p class="deed-range">${PLN.format(range.p25)}–${PLN.format(range.p75)} zł/m²</p>
      <p>Tyle kosztowała połowa mieszkań: ${escapeHtml(townName)}, ${BUCKET_TEXT[bucket]}, rynek wtórny.
        ${summary.p != null ? deedPosition(summary.p / summary.ar, range) : ""}</p>
      <p class="muted">Liczba aktów: ${PLN.format(range.n)}, z ostatnich ${escapeHtml(statistics.window_months)} miesięcy${lastDeed ? `, ostatni z ${escapeHtml(lastDeed)}` : ""}.
        ${range.n < 30 ? "To mało, traktuj zakres orientacyjnie." : ""}</p>
      ${stale ? '<p class="warn">Rejestr dla tej miejscowości jest opóźniony. Ceny mogą być nieaktualne.</p>' : ""}`;
  }

  async function showDeeds(section, entry) {
    const s = entry.s || {};
    const heading = "<h3>Akty notarialne (rejestr cen RCN)</h3>";
    if (s.ty === "house") { section.innerHTML = `${heading}<p>Dla domów nie mamy wiarygodnych cen z aktów.</p>`; return; }
    if (!s.ar || !s.lc) { section.innerHTML = `${heading}<p>Nie znamy metrażu lub miejscowości, więc nie porównamy tej oferty z aktami.</p>`; return; }
    section.innerHTML = `${heading}<p class="muted">Wczytujemy ceny z aktów…</p>`;
    try {
      section.innerHTML = heading + deedRange(s, await requestDeedStatistics(entry.r));
    } catch (error) {
      section.innerHTML = `${heading}<p>Nie udało się wczytać cen z aktów.</p><button type="button" class="button-quiet">Spróbuj ponownie</button>`;
      section.querySelector("button").addEventListener("click", () => showDeeds(section, entry));
    }
  }

  function listingFrom(entry, result) {
    if (!entry) return { url: result.url, seen: { p: null, gone: false, sold: false, rl: null, missing: true } };
    const s = entry.s || {};
    return {
      url: savedUrlOf(entry, result), type: s.ty, title: s.ti, locality: s.lc, area: s.ar, rooms: s.rm, price: s.p,
      seen: { p: s.p, gone: Boolean(entry.a || entry.x), sold: s.sd === true, rl: s.rl || 0 },
    };
  }

  function toggleSaved(button, entry, result) {
    const listing = listingFrom(entry, result);
    const before = RentgenSaved.has(listing.url);
    RentgenSaved.toggle(listing, entry ? entry.r : null);
    const after = RentgenSaved.has(listing.url);
    button.setAttribute("aria-pressed", String(after));
    button.textContent = after ? "Zapisane" : "Zapisz";
    const status = button.closest(".lookup-card, .lookup-miss").querySelector(".save-status");
    if (before === after) status.textContent = "Nie udało się zapisać w tej przeglądarce.";
    else status.innerHTML = after ? 'Zapisane. Pokażemy zmiany przy następnej wizycie. <a href="zapisane.html">Otwórz zapisane</a>' : "Usunięto z zapisanych.";
  }

  function coverageList(manifest) {
    const regions = (manifest && manifest.regions) || [];
    if (!regions.length) return "<li>Żaden region nie jest jeszcze opublikowany.</li>";
    return regions.map((region) =>
      `<li>${escapeHtml(region.label)}, dane z ${escapeHtml(day(region.updated) || "nieznanej daty")}</li>`).join("");
  }

  function missMessage(result) {
    const portals = RentgenLookup.PORTALS.map((p) => p.label).join(", ");
    if (result.status === "unsupported")
      return `<div class="lookup-miss"><h2>To nie jest link z obsługiwanego portalu</h2>
        <p>Obsługujemy linki do pojedynczych ogłoszeń z: ${escapeHtml(portals)}.</p></div>`;
    if (result.status === "not-an-ad")
      return `<div class="lookup-miss"><h2>To nie wygląda na link do ogłoszenia</h2>
        <p>Link z ${escapeHtml(result.portal.label)} nie zawiera numeru ogłoszenia. Otwórz samo ogłoszenie (nie listę wyników) i skopiuj jego adres.</p></div>`;
    return `<div class="lookup-miss"><h2>Nie mamy jeszcze tego ogłoszenia</h2>
      <p>Możesz je zapisać. Damy znać na liście zapisanych, gdy pojawi się w naszych danych.</p>
      <div class="actions">${saveButton(result.url, -1)}</div><p class="save-status" role="status"></p>
      <h3>Dlaczego go nie ma</h3>
      <ul>
        <li>Ogłoszenie jest nowsze niż ostatnia aktualizacja danych. Sprawdź ponownie jutro.</li>
        <li>Nieruchomość leży poza województwami, które obsługujemy:<ul>${coverageList(result.manifest)}</ul></li>
        <li>Otodom i OLX nie pokazują nam wszystkich ogłoszeń.</li>
        <li>Zbieramy tylko sprzedaż domów i mieszkań. Nie zbieramy najmu, działek ani lokali użytkowych.</li>
      </ul></div>`;
  }

  function render(result) {
    const target = $("#lookup-result");
    const matches = result.status === "found" ? result.matches : [];
    const several = matches.length > 1
      ? `<p class="hint">Ten link pasuje do kilku ofert (${matches.length}). Nieruchomość mogła wrócić na rynek po przerwie albo być opisana osobno na różnych portalach.</p>` : "";
    target.innerHTML = matches.length
      ? several + matches.map((entry, index) => matchCard(entry, index, result)).join("") : missMessage(result);
    target.querySelectorAll(".save-offer").forEach((button) => {
      button.addEventListener("click", () => toggleSaved(button, matches[Number(button.dataset.match)], result));
    });
    target.querySelectorAll("[data-deeds]").forEach((section) => showDeeds(section, matches[Number(section.dataset.deeds)]));
  }

  function rememberQuery(url) {
    try {
      const page = new URL(location.href);
      ["u", "url", "text", "title"].forEach((name) => page.searchParams.delete(name));
      if (url) page.searchParams.set("u", url);
      history.replaceState(null, "", page.pathname + page.search + page.hash);
    } catch (e) {}
  }

  let latestRequest = 0;

  function withProtocol(input) {
    const text = String(input || "").trim();
    return /^(?:[\w-]+\.)+(?:pl|com)\/\S+$/i.test(text) ? `https://${text}` : text;
  }

  async function check(input) {
    const target = $("#lookup-result");
    const request = ++latestRequest;
    target.innerHTML = '<p class="hint" role="status">Sprawdzamy ogłoszenie…</p>';
    try {
      const result = await RentgenLookup.find(withProtocol(input), { base: document.baseURI });
      if (request !== latestRequest) return;
      rememberQuery(result.url);
      $("#lookup-url").value = result.url || "";
      render(result);
    } catch (error) {
      if (request !== latestRequest) return;
      target.innerHTML = '<div class="lookup-miss"><h2>Nie udało się pobrać spisu ogłoszeń</h2><button type="button" class="button">Spróbuj ponownie</button></div>';
      target.querySelector("button").addEventListener("click", () => check(input));
    }
  }

  function sharedInput() {
    const params = new URLSearchParams(location.search);
    return ["u", "url", "text", "title"].map((name) => params.get(name))
      .map((value) => RentgenLookup.extractUrl(value) || (value && /^https?:/i.test(value.trim()) ? value.trim() : null))
      .find(Boolean) || null;
  }

  function wireBookmarklet() {
    const page = new URL("sprawdz.html", document.baseURI).href;
    $("#bookmarklet").href =
      `javascript:void(window.open(${JSON.stringify(page + "?u=")}+encodeURIComponent(location.href)))`;
    $("#bookmarklet").addEventListener("click", (event) => {
      event.preventDefault();
      $("#bookmarklet-help").textContent = "Nie klikaj tutaj. Przeciągnij przycisk na pasek zakładek.";
    });
  }

  $("#lookup-form").addEventListener("submit", (event) => {
    event.preventDefault();
    check($("#lookup-url").value);
  });
  $("#lookup-url").addEventListener("paste", () => setTimeout(() => {
    if (RentgenLookup.portalKey(withProtocol($("#lookup-url").value))) check($("#lookup-url").value);
  }));
  wireBookmarklet();
  const initial = sharedInput();
  if (initial) { $("#lookup-url").value = initial; check(initial); }
})();
