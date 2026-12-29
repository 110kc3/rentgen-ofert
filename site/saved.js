(function (root) {
  "use strict";
  const lookup = root.RentgenLookup || (typeof require === "function" ? require("./lookup.js") : null);
  const ITEMS_KEY = "rentgen.saved.v1";
  const SEARCHES_KEY = "rentgen.searches.v1";
  const STATUSES = ["todo", "viewed", "rejected"];
  const TYPES = ["flat", "house"];
  const SEARCH_KEY_LIMIT = 3000;
  const SEEN_KEY_LIMIT = 6000;
  const NOTE_LIMIT = 2000;
  const PARALLEL_LOOKUPS = 6;
  const REGION_PATTERN = /^[a-z]+(?:-[a-z]+)*$/;
  const CHANGE_ORDER = ["price-down", "sold", "gone", "back", "found", "price-up", "missing"];
  const PLN = new Intl.NumberFormat("pl-PL");

  const listeners = new Set();
  const observations = new Map();
  const cache = new Map();

  const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
  const numberOrNull = (value) => (isNumber(value) && value >= 0 ? value : null);
  const textOrNull = (value, limit) => (typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : null);
  const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  const copy = (value) => JSON.parse(JSON.stringify(value));

  function webAddress(value) {
    if (typeof value !== "string" || value.length > 2000) return null;
    try {
      const parsed = new URL(value.trim());
      return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password ? value.trim() : null;
    } catch (error) { return null; }
  }

  const keyOf = (url) => lookup.portalKey(url) || `url:${url}`;
  const isTrackable = (id) => !id.startsWith("url:");

  function hashOf(value) {
    if (isNumber(value)) return value >>> 0;
    const text = String(value);
    let hash = 0x811c9dc5 | 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return hash >>> 0;
  }

  const uniqueHashes = (keys) => [...new Set((Array.isArray(keys) ? keys : []).map(hashOf))];

  function normalizeSeen(value) {
    if (!value || typeof value !== "object") return null;
    return {
      p: numberOrNull(value.p), gone: value.gone === true, sold: value.sold === true, rl: numberOrNull(value.rl),
      ...(value.missing === true ? { missing: true } : {}),
    };
  }

  function normalizeItem(value) {
    const url = value && webAddress(value.url);
    if (!url) return null;
    return {
      id: keyOf(url), url,
      region: REGION_PATTERN.test(value.region || "") ? value.region : null,
      type: oneOf(value.type, TYPES, null),
      title: textOrNull(value.title, 200),
      town: textOrNull(value.town, 100),
      area: numberOrNull(value.area),
      rooms: numberOrNull(value.rooms),
      price: numberOrNull(value.price),
      image: webAddress(value.image),
      savedAt: Number.isFinite(Date.parse(value.savedAt)) ? new Date(value.savedAt).toISOString() : new Date().toISOString(),
      note: typeof value.note === "string" ? value.note.slice(0, NOTE_LIMIT) : "",
      status: oneOf(value.status, STATUSES, "todo"),
      seen: normalizeSeen(value.seen),
    };
  }

  function canonicalSnapshot(snapshot) {
    const chosen = Object.entries(snapshot || {})
      .filter(([name, value]) => name !== "sort" && value !== null && value !== undefined && value !== "" && value !== "all"
        && value !== false && !(Array.isArray(value) && !value.length))
      .map(([name, value]) => [name, Array.isArray(value) ? value.map(String).sort() : value]);
    return Object.fromEntries(chosen.sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  const signatureOf = (region, snapshot) =>
    `${region}|${JSON.stringify(Object.entries(canonicalSnapshot(snapshot)).map(([name, value]) => [name, Array.isArray(value) ? value : String(value)]))}`;

  function normalizeSearch(value) {
    if (!value || !REGION_PATTERN.test(value.region || "")) return null;
    if (!value.snapshot || typeof value.snapshot !== "object" || Array.isArray(value.snapshot)) return null;
    const snapshot = canonicalSnapshot(value.snapshot);
    return {
      id: hashOf(signatureOf(value.region, snapshot)).toString(36),
      region: value.region,
      label: textOrNull(value.label, 300) || "Wszystkie oferty",
      snapshot,
      keys: uniqueHashes(value.keys).slice(0, SEEN_KEY_LIMIT),
      at: Number.isFinite(Date.parse(value.at)) ? new Date(value.at).toISOString() : new Date().toISOString(),
    };
  }

  function rawText(storageKey) {
    try { return root.localStorage.getItem(storageKey); } catch (error) { return null; }
  }

  function parseItems(raw, normalize) {
    let parsed;
    try { parsed = JSON.parse(raw || "null"); } catch (error) { return []; }
    if (!parsed || !Array.isArray(parsed.items)) return [];
    const byId = new Map();
    parsed.items.map(normalize).filter(Boolean).forEach((entry) => {
      if (!byId.has(entry.id)) byId.set(entry.id, entry);
    });
    return [...byId.values()];
  }

  function read(storageKey, normalize) {
    const raw = rawText(storageKey);
    const known = cache.get(storageKey);
    if (known && known.raw === raw) return known.items;
    const items = parseItems(raw, normalize);
    cache.set(storageKey, { raw, items });
    return items;
  }

  const readItems = () => read(ITEMS_KEY, normalizeItem);
  const readSearches = () => read(SEARCHES_KEY, normalizeSearch);

  function store(storageKey, items) {
    try {
      root.localStorage.setItem(storageKey, JSON.stringify({ v: 1, items }));
      return true;
    } catch (error) { return false; }
  }

  function notify(detail) {
    showCount();
    listeners.forEach((listener) => listener(detail));
  }

  function write(storageKey, items) {
    const stored = store(storageKey, items);
    if (stored) notify({ external: false });
    return stored;
  }

  function isWritable() {
    const probe = "rentgen.probe";
    try {
      root.localStorage.setItem(probe, "1");
      root.localStorage.removeItem(probe);
      return true;
    } catch (error) { return false; }
  }

  const list = () => copy(readItems());
  const searches = () => copy(readSearches());

  function has(url) {
    const id = keyOf(url);
    return readItems().some((item) => item.id === id);
  }

  function itemFromListing(listing, region) {
    const gone = Boolean(listing.delisted || listing.detail_key);
    return normalizeItem({
      ...listing,
      region,
      town: listing.locality || listing.town,
      savedAt: new Date().toISOString(),
      note: "", status: "todo",
      seen: listing.seen || (gone ? { p: listing.price, gone, sold: Boolean(listing.sold), rl: null } : null),
    });
  }

  function toggle(listing, region) {
    if (has(listing.url)) { remove(keyOf(listing.url)); return false; }
    const item = itemFromListing(listing, region);
    return Boolean(item) && write(ITEMS_KEY, [...readItems(), item]);
  }

  function update(id, changes) {
    return write(ITEMS_KEY, readItems().map((item) => (item.id === id ? normalizeItem({ ...item,
      ...(changes.note === undefined ? {} : { note: changes.note }),
      ...(changes.status === undefined ? {} : { status: changes.status }) }) : item)));
  }

  function remove(id) {
    return write(ITEMS_KEY, readItems().filter((item) => item.id !== id));
  }

  function cachedFetcher(fetcher) {
    const responses = new Map();
    return (url, options) => {
      if (!responses.has(url)) {
        responses.set(url, fetcher(url, options).then(async (response) => {
          const body = response.ok ? await response.json() : null;
          return { ok: response.ok, status: response.status, json: async () => body };
        }));
      }
      return responses.get(url);
    };
  }

  const isArchived = (match) => Boolean(match.a || match.x);

  function looksLike(item, summary) {
    if (item.type && summary.ty && item.type !== summary.ty) return false;
    return !isNumber(item.area) || !isNumber(summary.ar) || Math.abs(item.area - summary.ar) <= 1;
  }

  function chooseMatch(item, matches) {
    const current = matches.filter((match) => !isArchived(match));
    return current.find((match) => match.c === item.url)
      || current.find((match) => looksLike(item, match.s || {}))
      || matches.find((match) => isArchived(match) && match.c === item.url)
      || matches.find((match) => isArchived(match) && looksLike(item, match.s || {}))
      || matches.find(isArchived)
      || null;
  }

  function observationOf(match) {
    const summary = match.s || {};
    const gone = isArchived(match);
    return { p: numberOrNull(summary.p), gone, sold: gone && summary.sd === true, rl: numberOrNull(summary.rl) || 0 };
  }

  function describeCurrent(match) {
    const summary = match.s || {};
    return {
      ...observationOf(match), href: match.href, region: match.r, image: null,
      title: summary.ti || null, type: summary.ty || null, town: summary.lc || null,
      area: numberOrNull(summary.ar), rooms: numberOrNull(summary.rm), firstSeen: summary.fs || null,
      delisted: summary.dl || null, sources: summary.src || [],
    };
  }

  function priceChangeOf(base, now) {
    if (!isNumber(base) || !isNumber(now) || base === now) return null;
    const amount = `${PLN.format(Math.abs(now - base))} zł`;
    return now < base ? { kind: "price-down", text: `Cena spadła o ${amount}` } : { kind: "price-up", text: `Cena wzrosła o ${amount}` };
  }

  function availabilityChangeOf(seen, now) {
    if (now.sold && !seen.sold) return { kind: "sold", text: "Sprzedane według aktu notarialnego" };
    if (now.gone && !seen.gone) return { kind: "gone", text: "Zniknęło z portali" };
    if (now.gone) return null;
    const relisted = isNumber(seen.rl) && now.rl > seen.rl;
    return seen.gone || relisted ? { kind: "back", text: "Wystawione ponownie" } : null;
  }

  function reappearanceOf(item, seen, now, otherChanges) {
    if (!seen.missing) return [];
    if (!isNumber(seen.p) && !isNumber(item.price)) return [{ kind: "found", text: "Mamy już dane tej oferty" }];
    return now.gone || otherChanges.length ? [] : [{ kind: "found", text: "Znów widzimy tę ofertę w danych" }];
  }

  const byImportance = (a, b) => CHANGE_ORDER.indexOf(a.kind) - CHANGE_ORDER.indexOf(b.kind);

  function changesOf(item, now) {
    const seen = item.seen || { p: item.price, gone: false, sold: false, rl: null };
    if (!now) return seen.missing ? [] : [{ kind: "missing", text: "Nie widzimy tej oferty w najnowszych danych" }];
    const changes = [
      priceChangeOf(isNumber(seen.p) ? seen.p : item.price, now.p),
      availabilityChangeOf(seen, now),
    ].filter(Boolean);
    return [...changes, ...reappearanceOf(item, seen, now, changes)].sort(byImportance);
  }

  function regionIsIndexed(item, manifest) {
    const regions = (manifest && manifest.regions) || [];
    return regions.some((region) => !item.region || region.slug === item.region);
  }

  async function checkItem(item, options) {
    if (!isTrackable(item.id)) return { item, changes: [], current: null, state: "untracked", notice: "Tego linku nie umiemy śledzić" };
    const found = await lookup.find(item.url, options);
    const match = chooseMatch(item, found.matches || []);
    if (!match && !regionIsIndexed(item, found.manifest))
      return { item, changes: [], current: null, state: "unavailable", notice: "Dane tego województwa są teraz niedostępne" };
    const current = match ? describeCurrent(match) : null;
    observations.set(item.id, current || "missing");
    return {
      item, changes: changesOf(item, current), current,
      state: !current ? "missing" : current.sold ? "sold" : current.gone ? "gone" : "current",
      notice: current ? null : "Nie widzimy tej oferty w najnowszych danych",
    };
  }

  async function runInParallel(tasks, limit) {
    const results = new Array(tasks.length);
    let next = 0;
    const worker = async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]();
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
    return results;
  }

  const importanceOf = (result) => (result.changes.length ? CHANGE_ORDER.indexOf(result.changes[0].kind) : CHANGE_ORDER.length);
  const byChangeThenNewest = (a, b) => importanceOf(a) - importanceOf(b) || b.item.savedAt.localeCompare(a.item.savedAt);

  async function refresh({ base, fetcher = root.fetch.bind(root) } = {}) {
    const options = { base, fetcher: cachedFetcher(fetcher) };
    let failure = null;
    const results = await runInParallel(list().map((item) => async () => {
      try { return await checkItem(item, options); } catch (error) {
        failure = error;
        return { item, changes: [], current: null, state: "failed", notice: "Nie udało się teraz sprawdzić tej oferty" };
      }
    }), PARALLEL_LOOKUPS);
    if (failure && results.every((result) => ["failed", "untracked"].includes(result.state))) throw failure;
    return results.sort(byChangeThenNewest);
  }

  function acknowledgeItem(item) {
    const observed = observations.get(item.id);
    if (!observed) return item;
    const base = item.seen || { p: item.price, gone: false, sold: false, rl: null };
    if (observed === "missing") return { ...item, seen: { ...base, missing: true } };
    const fillEmpty = (name) => item[name] ?? observed[name];
    return normalizeItem({
      ...item,
      ...Object.fromEntries(["region", "type", "title", "town", "area", "rooms"].map((name) => [name, fillEmpty(name)])),
      price: item.price ?? observed.p,
      seen: { p: observed.p ?? base.p, gone: observed.gone, sold: observed.sold, rl: observed.rl },
    });
  }

  function acknowledge(id = null) {
    return write(ITEMS_KEY, readItems().map((item) => (id === null || item.id === id ? acknowledgeItem(item) : item)));
  }

  function searchFor(region, snapshot) {
    const signature = signatureOf(region, snapshot);
    const found = readSearches().find((search) => signatureOf(search.region, search.snapshot) === signature);
    return found ? copy(found) : null;
  }

  function saveSearch({ region, snapshot, label, keys }) {
    if (uniqueHashes(keys).length > SEARCH_KEY_LIMIT) return false;
    const search = normalizeSearch({ region, snapshot, label, keys });
    if (!search) return false;
    return write(SEARCHES_KEY, [...readSearches().filter((other) => other.id !== search.id), search]) && copy(search);
  }

  function newKeys(search, keys) {
    const known = new Set((search && search.keys) || []);
    return (Array.isArray(keys) ? keys : []).filter((key) => !known.has(hashOf(key)));
  }

  function acknowledgeSearch(id, keys) {
    const now = uniqueHashes(keys);
    return write(SEARCHES_KEY, readSearches().map((search) => (search.id === id
      ? { ...search, keys: [...new Set([...now, ...search.keys])].slice(0, Math.min(SEEN_KEY_LIMIT, Math.max(SEARCH_KEY_LIMIT, now.length))), at: new Date().toISOString() }
      : search)));
  }

  function removeSearch(id) {
    return write(SEARCHES_KEY, readSearches().filter((search) => search.id !== id));
  }

  function exportText() {
    return JSON.stringify({ app: "rentgen-ofert", v: 1, exportedAt: new Date().toISOString(), saved: list(), searches: searches() }, null, 2);
  }

  function mergeEntries(known, incoming, normalize) {
    const ids = new Set(known.map((entry) => entry.id));
    const accepted = incoming.map(normalize);
    const fresh = accepted.filter((entry) => entry && !ids.has(entry.id) && ids.add(entry.id));
    return { items: [...known, ...fresh], added: fresh.length, rejected: accepted.filter((entry) => !entry).length };
  }

  function importText(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (error) { return { added: 0, rejected: 1 }; }
    const lists = parsed && [parsed.saved || parsed.items, parsed.searches].map((entries) => (Array.isArray(entries) ? entries : null));
    if (!lists || !lists.some(Boolean)) return { added: 0, rejected: 1 };
    const previousItems = readItems();
    const offers = mergeEntries(previousItems, lists[0] || [], normalizeItem);
    const queries = mergeEntries(readSearches(), lists[1] || [], normalizeSearch);
    if (offers.added && !store(ITEMS_KEY, offers.items)) return false;
    if (queries.added && !store(SEARCHES_KEY, queries.items)) {
      if (offers.added) store(ITEMS_KEY, previousItems);
      return false;
    }
    notify({ external: false });
    return { added: offers.added + queries.added, rejected: offers.rejected + queries.rejected };
  }

  function hasReadableItems(storageKey) {
    try { return Array.isArray(JSON.parse(rawText(storageKey)).items); } catch (error) { return false; }
  }

  function readDocument() {
    return {
      v: 1,
      items: hasReadableItems(ITEMS_KEY) ? list() : null,
      searches: hasReadableItems(SEARCHES_KEY) ? searches() : null,
    };
  }

  function replaceDocument(next) {
    const accepted = (entries, normalize) => entries.map(normalize).filter(Boolean);
    const stored = store(ITEMS_KEY, accepted(next.items, normalizeItem))
      && store(SEARCHES_KEY, accepted(next.searches, normalizeSearch));
    notify({ external: true });
    return stored;
  }

  function onChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function showCount() {
    if (!root.document) return;
    const count = readItems().length;
    root.document.querySelectorAll("[data-saved-count]").forEach((badge) => {
      badge.textContent = count ? PLN.format(count) : "";
      badge.hidden = !count;
    });
  }

  function start() {
    if (!root.document) return;
    showCount();
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", showCount);
    root.addEventListener("storage", (event) => {
      if ([ITEMS_KEY, SEARCHES_KEY, null].includes(event.key)) notify({ external: true });
    });
    root.addEventListener("pageshow", showCount);
  }

  root.RentgenSaved = {
    acknowledge, acknowledgeSearch, exportText, has, importText, isWritable, keyOf, list, newKeys, onChange,
    readDocument, refresh, remove, removeSearch, replaceDocument, saveSearch, searchFor, searches, toggle, update,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RentgenSaved;
  start();
})(typeof globalThis !== "undefined" ? globalThis : this);
