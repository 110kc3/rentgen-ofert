"use strict";

(() => {
  const PLN = new Intl.NumberFormat("pl-PL");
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
    .lead { font-weight: 700; margin: 2px 0 4px; }
    .good { color: #1a7f37; font-weight: 600; }
    .down { color: #1a7f37; font-weight: 700; }
    .up { color: #b42318; font-weight: 700; }
    .muted { color: #6b7280; }
    a { display: inline-block; margin-top: 8px; color: #fff; background: #1f6feb; border-radius: 8px;
      padding: 6px 10px; text-decoration: none; font-weight: 600; }
    @media (max-width: 600px) {
      .panel { left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); max-width: none;
        font-size: 14px; padding: 10px 12px; }
      .close { font-size: 24px; min-width: 44px; min-height: 44px; margin: -12px -12px -12px 0; }
      a { display: block; text-align: center; padding: 10px 12px; }
    }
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

  function foundBody(entry, count) {
    const s = entry.s || {};
    const rows = [];
    const lead = RentgenLookup.headline(entry);
    if (lead) rows.push(`<div class="lead">${escapeHtml(lead)}</div>`);
    const leverage = RentgenLookup.leverage(entry);
    if (leverage) rows.push(`<div class="row good">${escapeHtml(leverage)}</div>`);
    if (s.p0 != null && s.p0 !== s.p)
      rows.push(`<div class="row muted">Pierwsza zanotowana cena: ${money(s.p0)}${s.p0d ? ` (${escapeHtml(s.p0d)})` : ""}</div>`);
    if (count > 1) rows.push(`<div class="row muted">Ten link ma ${count} historie w bazie.</div>`);
    return rows.join("") + `<a href="${escapeHtml(entry.href)}" target="_blank" rel="noopener">Pełna historia i argumenty →</a>`;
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
    if (!key) { remove(); chrome.runtime.sendMessage({ type: "rentgen-clear" }); return; }
    chrome.runtime.sendMessage({ type: "rentgen-lookup", url }, (response) => {
      if (chrome.runtime.lastError || location.href !== url || dismissedKeys().includes(key)) return;
      if (!response || !response.ok) { remove(); return; }
      const result = response.result;
      if (result.status === "found") show(key, foundBody(result.matches[0], result.matches.length));
      else remove();
    });
  }

  inspect();
  setInterval(inspect, 1000);
})();
