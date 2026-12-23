"use strict";

(() => {
  const PLN = new Intl.NumberFormat("pl-PL");
  const PCT = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });
  const TYPE = { flat: "Mieszkanie", house: "Dom" };
  const SOURCE = { otodom: "Otodom", olx: "OLX", gratka: "Gratka", morizon: "Morizon", "nieruchomosci-online": "n-online" };
  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (value) => (typeof value === "number" ? `${PLN.format(value)} zł` : "—");
  const day = (value) => String(value || "").slice(0, 10);

  function regionLabel(manifest, slug) {
    const region = (manifest.regions || []).find((entry) => entry.slug === slug);
    return region ? region.label : slug;
  }

  function statusLine(entry) {
    const s = entry.s || {};
    if (entry.a && s.sd) return `Sprzedane (wg RCN) — zniknęło z portali ${escapeHtml(s.dl || "")}`;
    if (entry.a) return `Wycofane lub sprzedane — zniknęło z portali ${escapeHtml(s.dl || "")}`;
    return "Aktualnie w ofercie";
  }

  function changeLine(summary) {
    const change = RentgenLookup.priceChange(summary);
    if (summary.p0 == null) return "—";
    if (!change) return "bez zmian";
    const cls = change.abs < 0 ? "down" : "up";
    const sign = change.abs < 0 ? "−" : "+";
    return `<span class="${cls}">${sign}${PLN.format(Math.abs(change.abs))} zł (${sign}${PCT.format(Math.abs(change.pct))}%)</span>`;
  }

  function matchCard(entry, manifest) {
    const s = entry.s || {};
    const facts = [TYPE[s.ty], s.ar != null ? `${PLN.format(s.ar)} m²` : null,
      s.rm != null ? `${s.rm} pok.` : null, s.lc].filter(Boolean).join(" · ");
    const firstPrice = s.p0 != null ? `${money(s.p0)}${s.p0d ? ` <span class="lookup-note">(${escapeHtml(s.p0d)})</span>` : ""}` : "—";
    const rows = [
      [entry.a ? "Ostatnia cena" : "Cena teraz", money(s.p)],
      ["Pierwsza zanotowana cena", firstPrice],
      ["Zmiana od tamtej pory", changeLine(s)],
      ...(s.pmax != null && s.pmax !== s.p && s.pmax !== s.p0 ? [["Najwyższa zanotowana", money(s.pmax)]] : []),
      ["Na rynku od", escapeHtml(s.fs || "—")],
      ["Status", statusLine(entry)],
      ["Portale", escapeHtml((s.src || []).map((id) => SOURCE[id] || id).join(", ") || "—")],
    ];
    const lead = RentgenLookup.headline(entry);
    const leverage = RentgenLookup.leverage(entry);
    return `<article class="lookup-card">
      <h2>${escapeHtml(s.ti || facts || "Oferta")}</h2>
      <div class="lookup-where">${escapeHtml(facts)} · ${escapeHtml(regionLabel(manifest, entry.r))}</div>
      ${lead ? `<p class="lookup-lead">${escapeHtml(lead)}</p>` : ""}
      ${leverage ? `<p class="lookup-leverage">${escapeHtml(leverage)}</p>` : ""}
      <dl>${rows.map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd>${value}</dd>`).join("")}</dl>
      <p class="lookup-note">Ceny notujemy od pierwszej obserwacji${s.p0d ? ` (${escapeHtml(s.p0d)})` : ""} — wcześniejszych zmian nie znamy. „Na rynku od” to data publikacji podana przez portal albo nasza pierwsza obserwacja, jeśli wcześniejsza.</p>
      <a class="lookup-open" href="${escapeHtml(entry.href)}">Pełna historia, zdjęcia i dane RCN →</a>
    </article>`;
  }

  function coverageList(manifest) {
    const regions = (manifest && manifest.regions) || [];
    if (!regions.length) return "<li>Żaden region nie jest jeszcze opublikowany.</li>";
    return regions.map((region) =>
      `<li>${escapeHtml(region.label)} — dane z ${escapeHtml(day(region.updated) || "nieznanej daty")}</li>`).join("");
  }

  function missMessage(result) {
    const portals = RentgenLookup.PORTALS.map((p) => p.label).join(", ");
    if (result.status === "unsupported")
      return `<div class="lookup-miss"><h2>To nie jest link z obsługiwanego portalu</h2>
        <p>Obsługujemy linki do pojedynczych ogłoszeń z: ${escapeHtml(portals)}.</p></div>`;
    if (result.status === "not-an-ad")
      return `<div class="lookup-miss"><h2>To nie wygląda na link do ogłoszenia</h2>
        <p>Link z ${escapeHtml(result.portal.label)} nie zawiera numeru ogłoszenia. Otwórz samo ogłoszenie (nie listę wyników) i skopiuj jego adres.</p></div>`;
    return `<div class="lookup-miss"><h2>Nie śledzimy tego ogłoszenia</h2>
      <p>Najczęstsze powody:</p>
      <ul>
        <li>Nieruchomość leży poza obsługiwanymi województwami:<ul>${coverageList(result.manifest)}</ul></li>
        <li>Ogłoszenie jest nowsze niż ostatnia aktualizacja danych — sprawdź ponownie jutro.</li>
        <li>Pokrycie Otodom i OLX jest częściowe: portale nie pokazują wszystkich wyników wyszukiwania.</li>
        <li>Śledzimy tylko sprzedaż domów i mieszkań — nie wynajem, działki ani lokale użytkowe.</li>
      </ul></div>`;
  }

  function render(result) {
    const target = $("#lookup-result");
    if (result.status !== "found") { target.innerHTML = missMessage(result); return; }
    const several = result.matches.length > 1
      ? `<p class="lookup-hint">Ten link występuje w ${result.matches.length} historiach — np. nieruchomość wróciła na rynek po wycofaniu.</p>` : "";
    target.innerHTML = several + result.matches.map((entry) => matchCard(entry, result.manifest)).join("");
  }

  function rememberQuery(url) {
    try {
      const page = new URL(location.href);
      ["u", "url", "text", "title"].forEach((name) => page.searchParams.delete(name));
      if (url) page.searchParams.set("u", url);
      history.replaceState(null, "", page.pathname + page.search + page.hash);
    } catch (e) {}
  }

  async function check(input) {
    const target = $("#lookup-result");
    target.innerHTML = `<div class="empty" role="status">Sprawdzanie…</div>`;
    try {
      const result = await RentgenLookup.find(input, { base: document.baseURI });
      rememberQuery(result.url);
      $("#lookup-url").value = result.url || "";
      render(result);
    } catch (error) {
      target.innerHTML = '<div class="lookup-miss" role="status"><h2>Nie udało się pobrać indeksu</h2><p>Spróbuj ponownie za chwilę.</p></div>';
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
      alert("Przeciągnij ten przycisk na pasek zakładek, a potem kliknij go na stronie ogłoszenia.");
    });
  }

  $("#lookup-form").addEventListener("submit", (event) => {
    event.preventDefault();
    check($("#lookup-url").value);
  });
  wireBookmarklet();
  const initial = sharedInput();
  if (initial) { $("#lookup-url").value = initial; check(initial); }
})();
