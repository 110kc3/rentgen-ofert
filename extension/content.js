"use strict";

(() => {
  const PLN = new Intl.NumberFormat("pl-PL");
  const PCT = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });
  const DISMISSED_KEY = "rentgen-dismissed";
  const STYLE = `
    :host { all: initial; }
    .panel { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; max-width: 340px;
      background: #fff; color: #1b1f24; border: 1px solid #d0d7de; border-radius: 12px;
      box-shadow: 0 6px 24px rgba(0,0,0,.18); padding: 12px 14px; font: 13px/1.45 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
    .head { display: flex; align-items: center; gap: 8px; font-weight: 700; margin-bottom: 4px; }
    .head span { flex: 1; color: #1f6feb; }
    .close { background: none; border: 0; font-size: 18px; line-height: 1; cursor: pointer; color: #6b7280; }
    .row { margin: 2px 0; }
    .down { color: #1a7f37; font-weight: 700; }
    .up { color: #b42318; font-weight: 700; }
    .muted { color: #6b7280; }
    a { display: inline-block; margin-top: 8px; color: #fff; background: #1f6feb; border-radius: 8px;
      padding: 6px 10px; text-decoration: none; font-weight: 600; }
    @media (prefers-color-scheme: dark) {
      .panel { background: #181c22; color: #e6e8eb; border-color: #2a2f37; }
      .muted, .close { color: #9aa3ad; }
    }`;

  let host = null;
  let lastUrl = null;

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (value) => `${PLN.format(value)} zł`;

  function remove() {
    if (host) host.remove();
    host = null;
  }

  function dismissedKeys() {
    try { return JSON.parse(sessionStorage.getItem(DISMISSED_KEY) || "[]"); } catch (e) { return []; }
  }

  function dismiss(key) {
    try { sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissedKeys(), key].slice(-50))); } catch (e) {}
    remove();
  }

  function changeLine(summary) {
    const change = RentgenLookup.priceChange(summary);
    if (!change) return summary.p0 ? `<div class="row">Cena bez zmian od ${escapeHtml(summary.fs || "pierwszej obserwacji")}</div>` : "";
    const cls = change.abs < 0 ? "down" : "up";
    const sign = change.abs < 0 ? "−" : "+";
    return `<div class="row">Cena: <span class="${cls}">${sign}${PCT.format(Math.abs(change.pct))}%</span>
      <span class="muted">(${money(summary.p0)} → ${money(summary.p)})</span></div>`;
  }

  function foundBody(entry, count) {
    const s = entry.s || {};
    const rows = [];
    if (s.fs) rows.push(`<div class="row">Na rynku od <b>${escapeHtml(s.fs)}</b></div>`);
    rows.push(changeLine(s));
    if (s.pc) rows.push(`<div class="row">Zmiany ceny: ${escapeHtml(String(s.pc))}</div>`);
    if (s.rl) rows.push(`<div class="row">Wystawiane ponownie: ${escapeHtml(String(s.rl))}×</div>`);
    if (entry.a) rows.push(`<div class="row"><b>${s.sd ? "Sprzedane wg RCN" : "Wcześniej wycofane"}</b> ${escapeHtml(s.dl || "")}</div>`);
    if (count > 1) rows.push(`<div class="row muted">Ten link ma ${count} historie w bazie.</div>`);
    return rows.join("") + `<a href="${escapeHtml(entry.href)}" target="_blank" rel="noopener">Pełna historia →</a>`;
  }

  function missBody(result) {
    const regions = ((result.manifest && result.manifest.regions) || []).map((r) => r.label).join(", ");
    return `<div class="row muted">Nie śledzimy tego ogłoszenia.</div>
      <div class="row muted">Obsługiwane: ${escapeHtml(regions || "brak opublikowanych regionów")}. Nowe ogłoszenia pojawiają się po najbliższej aktualizacji.</div>`;
  }

  function show(key, body) {
    remove();
    host = document.createElement("div");
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>${STYLE}</style><div class="panel" role="complementary" aria-label="Rentgen ofert">
      <div class="head"><span>Rentgen ofert</span><button class="close" type="button" aria-label="Zamknij">×</button></div>
      ${body}</div>`;
    root.querySelector(".close").addEventListener("click", () => dismiss(key));
    document.documentElement.appendChild(host);
  }

  function inspect() {
    const url = location.href;
    if (url === lastUrl) return;
    lastUrl = url;
    const key = RentgenLookup.portalKey(url);
    if (!key || dismissedKeys().includes(key)) { remove(); return; }
    chrome.runtime.sendMessage({ type: "rentgen-lookup", url }, (response) => {
      if (chrome.runtime.lastError || location.href !== url) return;
      if (!response || !response.ok) { remove(); return; }
      const result = response.result;
      if (result.status === "found") show(key, foundBody(result.matches[0], result.matches.length));
      else if (result.status === "missing") show(key, missBody(result));
      else remove();
    });
  }

  inspect();
  setInterval(inspect, 1000);
})();
