(function (root) {
  "use strict";
  const PORTALS = [
    { id: "otodom", label: "Otodom", domain: "otodom.pl", pattern: /-ID([0-9A-Za-z]{3,})(?:[/.]|$)/ },
    { id: "olx", label: "OLX", domain: "olx.pl", pattern: /-ID([0-9A-Za-z]{3,})\.html$/ },
    { id: "gratka", label: "Gratka", domain: "gratka.pl", pattern: /\/ob\/(\d{4,})(?:\/|$)/ },
    { id: "morizon", label: "Morizon", domain: "morizon.pl", pattern: /mzn(\d{4,})(?:[/.]|$)/ },
    { id: "nol", label: "nieruchomosci-online", domain: "nieruchomosci-online.pl", pattern: /\/(\d{4,})\.html$/ },
  ];

  function portalOf(url) {
    let parsed;
    try { parsed = new URL(String(url).trim()); } catch (e) { return null; }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const portal = PORTALS.find(p => host === p.domain || host.endsWith("." + p.domain));
    return portal ? { portal, path: parsed.pathname } : null;
  }

  function portalKey(url) {
    const found = portalOf(url);
    if (!found) return null;
    const match = found.path.match(found.portal.pattern);
    return match ? `${found.portal.id}:${match[1]}` : null;
  }

  function extractUrl(text) {
    const match = String(text || "").match(/https?:\/\/[^\s<>"']+/i);
    return match ? match[0].replace(/[),.;!?]+$/, "") : null;
  }

  function shardOf(key, n) {
    let h = 0x811c9dc5 | 0;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
    return (h >>> 0) % n;
  }

  function validManifest(manifest) {
    return manifest && manifest.schema === 1 && Number.isInteger(manifest.shards)
      && manifest.shards > 0 && Array.isArray(manifest.regions);
  }

  async function fetchJson(url, fetcher, options) {
    const response = await fetcher(url, { credentials: "omit", ...options });
    if (!response.ok) throw Error(`Lookup HTTP ${response.status}`);
    return response.json();
  }

  function cardHref(entry, siteBase) {
    const target = new URL(`region/${entry.r}/`, siteBase);
    if (entry.a) target.searchParams.set("a", entry.a);
    else target.searchParams.set("o", entry.c);
    return target.href;
  }

  async function find(input, { base, fetcher = root.fetch.bind(root) } = {}) {
    const url = extractUrl(input) || String(input || "").trim();
    const found = portalOf(url);
    const key = portalKey(url);
    if (!found) return { status: "unsupported", url };
    if (!key) return { status: "not-an-ad", url, portal: found.portal };
    const lookupBase = new URL("lookup/", base);
    const manifest = await fetchJson(new URL("manifest.json", lookupBase).href, fetcher, { cache: "no-store" });
    if (!validManifest(manifest)) throw Error("Invalid lookup manifest");
    const shard = String(shardOf(key, manifest.shards)).padStart(3, "0");
    const table = await fetchJson(new URL(`${shard}.json?v=${manifest.v}`, lookupBase).href, fetcher);
    const matches = (table && Array.isArray(table[key]) ? table[key] : [])
      .filter(entry => entry && typeof entry.r === "string" && /^[a-z]+(?:-[a-z]+)*$/.test(entry.r)
        && (typeof entry.c === "string" || typeof entry.a === "string"))
      .map(entry => ({ ...entry, href: cardHref(entry, base) }));
    return { status: matches.length ? "found" : "missing", url, key, portal: found.portal, manifest, matches };
  }

  function priceChange(summary) {
    const first = summary.p0, now = summary.p;
    if (typeof first !== "number" || typeof now !== "number" || !first || first === now) return null;
    return { abs: now - first, pct: (now - first) / first * 100 };
  }

  const PLN = new Intl.NumberFormat("pl-PL");
  const PCT = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });

  function daysBetween(date, now) {
    const time = Date.parse(date);
    return Number.isFinite(time) ? Math.max(0, Math.floor((now - time) / 864e5)) : null;
  }

  function times(count) {
    return count === 1 ? "1 raz" : `${count} razy`;
  }

  function headline(entry, now = Date.now()) {
    const s = (entry && entry.s) || {};
    const parts = [];
    const days = s.fs ? daysBetween(s.fs, now) : null;
    if (entry && entry.a) parts.push(s.sd ? `Sprzedane wg RCN, zniknęło z portali ${s.dl || ""}`.trim() : `Wycofane z portali ${s.dl || ""}`.trim());
    else if (days != null) parts.push(`Na rynku od ${days} dni`);
    const change = priceChange(s);
    if (change && change.abs < 0)
      parts.push(`cena obniżona${s.pc ? ` ${times(s.pc)}` : ""}, łącznie o ${PCT.format(-change.pct)}% (${PLN.format(-change.abs)} zł)`);
    else if (change)
      parts.push(`cena podniesiona o ${PCT.format(change.pct)}% (${PLN.format(change.abs)} zł)`);
    else if (s.p0d)
      parts.push(`cena bez zmian od ${s.p0d}`);
    if (s.rl) parts.push(`wystawione ponownie ${times(s.rl)}`);
    const text = parts.join(" · ");
    return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : "";
  }

  function leverage(entry, now = Date.now()) {
    const s = (entry && entry.s) || {};
    if (entry && entry.a) return null;
    const days = s.fs ? daysBetween(s.fs, now) : null;
    const change = priceChange(s);
    const signals = [days != null && days >= 90, Boolean(change && change.abs < 0), Boolean(s.rl)].filter(Boolean).length;
    if (signals >= 2) return "Sprzedający już czeka lub ustępował — jest przestrzeń do negocjacji.";
    if (signals === 1) return "Jest jeden argument do negocjacji — szczegóły w pełnej historii.";
    return null;
  }

  root.RentgenLookup = { PORTALS, extractUrl, find, headline, leverage, portalKey, priceChange, shardOf };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RentgenLookup;
})(typeof globalThis !== "undefined" ? globalThis : this);
