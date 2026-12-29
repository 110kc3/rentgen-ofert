"use strict";

function buildLocalityOptions() {
  const counts = new Map();
  for (const l of state.all) {
    const n = normLoc(l.locality);
    if (n) counts.set(n, (counts.get(n) || 0) + 1);
  }
  locOptions = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"));
  renderLocalityList("");
}

function renderLocalityList(term) {
  const wanted = foldTown(term || "");
  const selected = new Set(state.localities);
  const matching = locOptions.filter(([name]) => !wanted || foldTown(name).includes(wanted));
  const shown = [...matching.filter(([name]) => selected.has(name)), ...matching.filter(([name]) => !selected.has(name))].slice(0, 500);
  $("#loc-list").innerHTML = shown.length
    ? shown.map(([name, count]) =>
        `<label class="ms-item"><input type="checkbox" value="${escapeHtml(name)}" ${selected.has(name) ? "checked" : ""}>` +
        `<span>${escapeHtml(name)}</span><b>${PLN.format(count)}</b></label>`).join("")
    : `<div class="ms-empty">Nie ma takiej miejscowości w ogłoszeniach.</div>`;
}

function syncLocalityLabel() {
  const chosen = state.localities;
  $("#loc-value").textContent = !chosen.length ? "Cały region" : chosen.length === 1 ? chosen[0]
    : `${chosen.length} ${pluralPl(chosen.length, "miejscowość", "miejscowości", "miejscowości")}`;
  $("#loc-btn").classList.toggle("has-sel", chosen.length > 0);
}

function removeLocality(loc) {
  state.localities = state.localities.filter((x) => x !== loc);
  renderLocalityList(($("#loc-search") || {}).value || "");
}

function wireLocality() {
  const pop = $("#loc-pop"), button = $("#loc-btn"), search = $("#loc-search");
  const setOpen = (open) => {
    pop.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) { search.value = ""; renderLocalityList(""); search.focus(); }
  };
  button.addEventListener("click", () => setOpen(pop.hidden));
  $("#loc-close").addEventListener("click", () => { setOpen(false); button.focus(); });
  $("#loc-ms").addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || pop.hidden) return;
    e.stopPropagation();
    setOpen(false);
    button.focus();
  });
  search.addEventListener("input", () => renderLocalityList(search.value));
  $("#loc-list").addEventListener("change", (e) => {
    const checkbox = e.target.closest('input[type="checkbox"]');
    if (!checkbox) return;
    const chosen = new Set(state.localities);
    checkbox.checked ? chosen.add(checkbox.value) : chosen.delete(checkbox.value);
    state.localities = [...chosen];
    apply();
  });
  $("#loc-clear").addEventListener("click", () => {
    state.localities = [];
    renderLocalityList(search.value);
    apply();
  });
  document.addEventListener("click", (e) => {
    if (!pop.hidden && !$("#loc-ms").contains(e.target)) setOpen(false);
  });
}

function wireControls() {
  document.querySelectorAll(".seg").forEach((seg) => {
    seg.addEventListener("click", (ev) => {
      const btn = ev.target.closest("button");
      if (!btn || btn.disabled) return;
      setSeg(seg.dataset.key, btn.dataset.val);
      if (inArchive()) state.pick = false;
      apply();
    });
  });
  let debounce;
  const debouncedApply = () => { clearTimeout(debounce); debounce = setTimeout(apply, 200); };
  ["min-price", "max-price", "min-area", "max-area", "min-rooms", "q"].forEach((id) => {
    $("#" + id).addEventListener("input", debouncedApply);
  });
  $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; apply(); });
  $("#distance").addEventListener("change", (e) => { state.distance = e.target.value; apply(); });
  $("#restored-clear").addEventListener("click", () => { resetAll(); focusIfLost("#filters-open"); });
  $("#filters-reset").addEventListener("click", resetAll);
  $("#view-switch").addEventListener("click", (e) => {
    const button = e.target.closest("button[data-pick]");
    if (button) setPick(button.dataset.pick === "1");
  });
}

function setPick(on) {
  if (state.pick === on) return;
  state.pick = on;
  if (on && inArchive()) setSeg("history", "all");
  apply();
}

function syncViewSwitch() {
  document.querySelectorAll("#view-switch button").forEach((button) => {
    button.setAttribute("aria-pressed", String((button.dataset.pick === "1") === state.pick));
  });
  $('#sort option[value="newest"]').textContent = state.pick ? "Najciekawsze" : "Najnowsze";
}

const phoneLayout = window.matchMedia("(max-width: 759px)");

function wireFilterPanel() {
  const controls = $("#controls"), panel = $("#filter-panel"), opener = $("#filters-open");
  let backWatcher = null;
  const isOpen = () => controls.classList.contains("panel-open");
  const describeAsDialog = (on) => {
    [["role", "dialog"], ["aria-modal", "true"], ["aria-labelledby", "filter-title"]].forEach(([name, value]) => {
      if (on) panel.setAttribute(name, value); else panel.removeAttribute(name);
    });
  };
  const setOpen = (open) => {
    controls.classList.toggle("panel-open", open);
    opener.setAttribute("aria-expanded", String(open));
    const asSheet = open && phoneLayout.matches;
    document.body.classList.toggle("panel-lock", asSheet);
    describeAsDialog(asSheet);
    if (backWatcher) { backWatcher.destroy(); backWatcher = null; }
    if (asSheet) {
      if (window.CloseWatcher) { backWatcher = new CloseWatcher(); backWatcher.onclose = () => { backWatcher = null; close(); }; }
      $("#filters-close").focus();
    }
  };
  const close = () => { setOpen(false); opener.focus(); };
  opener.addEventListener("click", () => setOpen(!isOpen()));
  $("#filters-close").addEventListener("click", close);
  $("#filters-apply").addEventListener("click", close);
  document.addEventListener("keydown", (e) => {
    if (!isOpen() || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") close();
    else if (e.key === "Tab" && phoneLayout.matches) keepFocusInside(panel, e);
  });
  document.addEventListener("click", (e) => {
    if (isOpen() && !phoneLayout.matches && !e.target.closest("#controls, dialog")) setOpen(false);
  });
  phoneLayout.addEventListener("change", () => setOpen(false));
}

function keepFocusInside(container, event) {
  const focusable = [...container.querySelectorAll("button, input, select, a[href], summary")]
    .filter((element) => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
  const first = focusable[0], last = focusable[focusable.length - 1];
  const leaving = event.shiftKey ? document.activeElement === first : document.activeElement === last;
  if (!leaving) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

function snapshot() {
  return {
    type: state.type, source: state.source, owner: state.owner, history: state.history,
    market: state.market, distance: state.distance, sort: state.sort, localities: state.localities,
    minPrice: $("#min-price").value, maxPrice: $("#max-price").value,
    minArea: $("#min-area").value, maxArea: $("#max-area").value,
    minRooms: $("#min-rooms").value, q: $("#q").value,
    ...(state.pick ? { pick: true } : {}),
  };
}

function isDefault(s) {
  return s.type === "all" && s.source === "all" && s.owner === "all" && s.history === "all" &&
    (!s.market || s.market === "all") && !s.pick &&
    s.distance === "all" && s.sort === "newest" && (!s.localities || !s.localities.length) &&
    !s.minPrice && !s.maxPrice && !s.minArea && !s.maxArea && !s.minRooms && !s.q;
}

function persist() {
  const snap = snapshot();
  try { localStorage.setItem(FILTER_KEY, JSON.stringify(snap)); } catch (e) {}
  writeFilterToAddress(snap);
}

function writeFilterToAddress(snap) {
  try {
    history.replaceState(history.state, "",
      RentgenRegion.withFilter(location.href, snap, isDefault(snap)));
  } catch (e) {}
}

function parseSnapshot(text) {
  try {
    const value = JSON.parse(text || "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (e) { return null; }
}

function storedFilter() {
  try { return parseSnapshot(localStorage.getItem(FILTER_KEY)); } catch (e) { return null; }
}

function restoreFilters() {
  const linked = parseSnapshot(new URLSearchParams(location.search).get("f"));
  if (linked) { applySnapshot(linked); return; }
  const stored = storedFilter();
  if (!stored) return;
  applySnapshot(stored);
  const snap = snapshot();
  if (isDefault(snap)) return;
  writeFilterToAddress(snap);
  $("#restored").hidden = false;
}

function setVal(id, value) {
  const el = $("#" + id);
  if (el) el.value = ["string", "number"].includes(typeof value) ? value : "";
}

function setSeg(key, val) {
  if (val == null) return;
  const seg = document.querySelector(`.seg[data-key="${key}"]`);
  if (!seg) return;
  const v = seg.querySelector(`button[data-val="${cssEsc(val)}"]`) ? val : "all";
  state[key] = v;
  seg.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("active", b.dataset.val === v);
    b.setAttribute("aria-pressed", String(b.dataset.val === v));
  });
}

function knownLocalities(names) {
  if (!Array.isArray(names)) return [];
  const known = new Set(locOptions.map(([name]) => name));
  return [...new Set(names.filter((name) => typeof name === "string" && name).flatMap((name) => {
    if (known.has(name)) return [name];
    const folded = foldTown(name);
    const same = locOptions.filter(([option]) => foldTown(option) === folded).map(([option]) => option);
    return same.length ? same : [name];
  }))];
}

function applySnapshot(s) {
  ["type", "source", "owner", "history", "market"].forEach((k) => setSeg(k, s[k]));
  state.distance = RentgenRegion.distanceForRegion(s.distance, Boolean(ANCHOR));
  $("#distance").value = state.distance;
  state.sort = Object.hasOwn(sorters, s.sort) ? s.sort : "newest";
  $("#sort").value = state.sort;
  state.pick = s.pick === true && !inArchive();
  state.localities = knownLocalities(s.localities);
  setVal("min-price", s.minPrice); setVal("max-price", s.maxPrice);
  setVal("min-area", s.minArea); setVal("max-area", s.maxArea);
  setVal("min-rooms", s.minRooms); setVal("q", s.q);
  renderLocalityList("");
}

function resetAll() {
  state.kwOnly = false;
  state.pick = false;
  ["type", "source", "owner", "history", "market"].forEach((k) => setSeg(k, "all"));
  state.distance = "all"; const d = $("#distance"); if (d) d.value = "all";
  state.sort = "newest"; const so = $("#sort"); if (so) so.value = "newest";
  state.localities = [];
  ["min-price", "max-price", "min-area", "max-area", "min-rooms", "q"].forEach((id) => {
    const el = $("#" + id); if (el) el.value = "";
  });
  renderLocalityList(($("#loc-search") || {}).value || "");
  apply();
}

function activeFilters() {
  const out = state.localities.map((loc) => ({ k: "loc:" + loc, label: loc }));
  if (state.type !== "all") out.push({ k: "seg:type", label: TYPE_LABEL[state.type] || state.type });
  const addNumber = (id, prefix, unit) => {
    const value = parseFloat($("#" + id).value);
    if (Number.isFinite(value)) out.push({ k: "num:" + id, label: `${prefix} ${PLN.format(value)} ${unit}` });
  };
  addNumber("min-price", "od", "zł"); addNumber("max-price", "do", "zł");
  addNumber("min-area", "od", "m²"); addNumber("max-area", "do", "m²");
  addNumber("min-rooms", "pokoje od", "");
  if (state.market !== "all") out.push({ k: "seg:market", label: MARKET_LABEL[state.market] || state.market });
  if (state.owner !== "all") out.push({ k: "seg:owner", label: OWNER_LABEL[state.owner] || state.owner });
  if (state.history !== "all") out.push({ k: "seg:history", label: HIST_LABEL[state.history] || state.history });
  if (state.source !== "all") out.push({ k: "seg:source", label: label(state.source) });
  if (state.distance !== "all") out.push({ k: "distance", label: `do ${state.distance} km od ${anchorLabel()}` });
  const q = ($("#q").value || "").trim();
  if (q) out.push({ k: "q", label: "„" + q + "”" });
  if (state.kwOnly) out.push({ k: "kw", label: "Tylko z KW" });
  return out.map((filter) => ({ ...filter, label: filter.label.trim() }));
}

function filterDims() {
  const ignored = inArchive() ? ["seg:owner", "seg:market", "seg:history"] : [];
  const out = activeFilters().filter(({ k }) => !k.startsWith("loc:") && !ignored.includes(k));
  if (state.localities.length) out.push({ k: "loc:*", label: "Miejsce: " + state.localities.join(", ") });
  return out;
}

function countWithout(pool, f, k) {
  const saved = { type: state.type, history: state.history, source: state.source, owner: state.owner,
                  market: state.market, distance: state.distance, kwOnly: state.kwOnly };
  const g = { ...f };
  if (k.startsWith("seg:")) state[k.slice(4)] = "all";
  else if (k === "kw") state.kwOnly = false;
  else if (k === "distance") state.distance = "all";
  else if (k === "loc:*") g.locs = null;
  else if (k === "num:min-price") g.minPrice = null;
  else if (k === "num:max-price") g.maxPrice = null;
  else if (k === "num:min-area") g.minArea = null;
  else if (k === "num:max-area") g.maxArea = null;
  else if (k === "num:min-rooms") g.minRooms = null;
  else if (k === "q") g.q = "";
  let n = 0;
  for (const l of pool) if (passes(l, g)) n++;
  Object.assign(state, saved);
  return n;
}

function topTowns(rows, k) {
  const c = new Map();
  for (const l of rows) {
    const t = normLoc(l.locality);
    if (t) c.set(t, (c.get(t) || 0) + 1);
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, k)
    .map(([t, n]) => `${escapeHtml(t)} (${n})`).join(", ");
}

function emptyMessage(pool, f) {
  const parts = [];
  if (state.kwOnly) parts.push(`<p>Brak ofert z powiązanym numerem KW. ${kwLinks.size
    ? 'Wyłącz „Tylko z KW”, otwórz ofertę i użyj „Powiąż KW” po sprawdzeniu adresu.'
    : 'W filtrach użyj „Wczytaj KW”, a potem powiąż rekord z ofertą po sprawdzeniu adresu.'}
    Brak powiązania nie oznacza braku księgi.</p>`);
  if (state.pick) parts.push(state.type === "house"
    ? `<p>Domów tak nie porównujemy. Nie mamy dla nich wiarygodnych cen z aktów.</p>`
    : `<p>Żadna oferta z widoku „Warto sprawdzić” nie pasuje do tych filtrów.</p>`);
  if (state.history === "sold_rcn") parts.push(confirmedSalesMessage(pool));

  const dims = filterDims()
    .map((d) => ({ ...d, n: countWithout(pool, f, d.k) }))
    .filter((d) => d.n > 0)
    .sort((a, b) => b.n - a.n);
  if (!parts.length) parts.push(`<p>Zmień filtry, aby zobaczyć oferty.</p>`);
  const actions = dims.map((d) => `<button type="button" class="chip" data-k="${escapeHtml(d.k)}">${escapeHtml(d.label)}<span class="n">${PLN.format(d.n)}</span></button>`);
  if (state.pick) actions.push(`<button type="button" class="chip" data-k="pick">Pokaż wszystkie oferty</button>`);
  actions.push(`<button type="button" class="chip reset" data-k="__all__">Wyczyść wszystko</button>`);
  if (dims.length) parts.push(`<p>Usuń jeden filtr. Liczba mówi, ile ogłoszeń wtedy zobaczysz.</p>`);
  return `<div class="empty"><h2>Nic nie pasuje do tych filtrów</h2>${parts.join("")}<div class="empty-actions">${actions.join("")}</div></div>`;
}

function confirmedSalesMessage(pool) {
  const all = pool.filter((l) => l.sold);
  if (!all.length) return `<p>Żadna obserwowana oferta nie ma jeszcze dopasowanego aktu notarialnego.</p>`;
  const stale = state.localities.map(staleOf).filter(Boolean).map((s) =>
    `<p class="empty-warn">${escapeHtml(s.name)}: ostatni akt notarialny w rejestrze cen (RCN) jest z ${escapeHtml(s.last)}. Nowszej sprzedaży nie możemy tu potwierdzić.</p>`).join("");
  const towns = topTowns(all, 4);
  return `<p>W archiwum są potwierdzone sprzedaże: ${PLN.format(all.length)}. Żadna nie pasuje do pozostałych filtrów.</p>${stale}` +
    (towns ? `<p class="empty-muted">Najwięcej: ${towns}.</p>` : "");
}

function setSegCount(sel, n, total) {
  const el = $(sel);
  if (!el || n == null) return;
  el.textContent = PLN.format(n);
  el.title = total != null && n !== total ? `${PLN.format(n)} z ${PLN.format(total)}` : "";
}

function updateSegCounts(viewLen) {
  const m = state.meta || {};
  setSegCount("#cnt-sold", state.history === "sold" ? viewLen : m.archive, m.archive);
  setSegCount("#cnt-sold-rcn", state.history === "sold_rcn" ? viewLen : m.sold_confirmed, m.sold_confirmed);
}

const VISIBLE_IN_BAR = new Set(["seg:type", "num:min-price", "num:max-price", "num:min-area", "num:max-area", "num:min-rooms"]);

function setFilterCount(selector, count) {
  $(selector).textContent = count;
  $(selector).hidden = count === 0;
}

function renderChips() {
  const active = activeFilters();
  const inPanel = active.filter(({ k }) => !k.startsWith("loc:"));
  setFilterCount("#filter-count", inPanel.length);
  setFilterCount("#more-count", inPanel.filter(({ k }) => !VISIBLE_IN_BAR.has(k)).length);
  const el = $("#chips");
  el.hidden = !active.length;
  el.innerHTML = active.length ? active.map(({ k, label: text }) =>
    `<button type="button" class="chip" data-k="${escapeHtml(k)}" aria-label="Usuń filtr: ${escapeHtml(text)}">${escapeHtml(text)}<span class="x" aria-hidden="true"></span></button>`).join("") +
    `<button type="button" class="chip reset" data-k="__all__">Wyczyść wszystko</button>` : "";
}

function clearFilter(k) {
  if (k === "__all__") { resetAll(); return; }
  if (k.startsWith("seg:")) setSeg(k.slice(4), "all");
  else if (k === "kw") state.kwOnly = false;
  else if (k === "pick") state.pick = false;
  else if (k === "distance") { state.distance = "all"; const d = $("#distance"); if (d) d.value = "all"; }
  else if (k === "loc:*") { state.localities = []; renderLocalityList(($("#loc-search") || {}).value || ""); }
  else if (k.startsWith("loc:")) removeLocality(k.slice(4));
  else if (k.startsWith("num:")) { const el = $("#" + k.slice(4)); if (el) el.value = ""; }
  else if (k === "q") { const el = $("#q"); if (el) el.value = ""; }
  apply();
}

function wireChips() {
  $("#chips").addEventListener("click", (e) => {
    const b = e.target.closest("button.chip");
    if (!b) return;
    clearFilter(b.dataset.k);
    ($("#chips .chip") || $("#filters-open")).focus();
  });
  $("#grid").addEventListener("click", (e) => {
    const b = e.target.closest(".empty button[data-k]");
    if (!b) return;
    e.stopPropagation();
    clearFilter(b.dataset.k);
    focusIfLost("#results");
  });
}

function currentFilters() {
  const num = (id) => { const v = parseFloat($("#" + id).value); return Number.isFinite(v) ? v : null; };
  return {
    minPrice: num("min-price"), maxPrice: num("max-price"),
    minArea: num("min-area"), maxArea: num("max-area"),
    minRooms: num("min-rooms"), q: $("#q").value.trim().toLowerCase(),
    locs: state.localities.length ? new Set(state.localities) : null,
  };
}

function passes(l, f) {
  if (state.kwOnly && !kwOf(l)) return false;
  const archiveMode = inArchive();
  if (state.history === "sold_rcn" && !l.sold) return false;
  if (!archiveMode && state.market === "primary" && !l.development) return false;
  if (!archiveMode && state.market === "secondary" && l.development) return false;
  if (state.type !== "all" && l.type !== state.type) return false;
  if (state.source !== "all" && !(l.sources || [l.source]).includes(state.source)) return false;
  if (!archiveMode && state.owner === "private" && l.is_private !== true) return false;
  if (!archiveMode && state.owner === "agency" && l.is_private !== false) return false;
  if (state.history === "relisted" && !l.relisted) return false;
  if (state.history === "rcn" && !(l.sales || []).length) return false;
  if (state.history === "dropped" && !cutOf(l)) return false;
  if (f.locs) {
    const n = normLoc(l.locality);
    if (!n || !f.locs.has(n)) return false;
  }
  if (state.distance !== "all") {
    const d = distOf(l);
    if (d == null || d > Number(state.distance)) return false;
  }
  if (f.minPrice != null && (l.price == null || l.price < f.minPrice)) return false;
  if (f.maxPrice != null && (l.price == null || l.price > f.maxPrice)) return false;
  if (f.minArea != null && (l.area == null || l.area < f.minArea)) return false;
  if (f.maxArea != null && (l.area == null || l.area > f.maxArea)) return false;
  if (f.minRooms != null && (l.rooms == null || l.rooms < f.minRooms)) return false;
  if (f.q) {
    const hay = `${l.title || ""} ${l.locality || ""} ${l.district || ""}`.toLowerCase();
    if (!hay.includes(f.q)) return false;
  }
  return true;
}

const foldTown = (s) => !s ? "" :
  s.replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFKD")
   .replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();

function bucketOf(type, area) {
  if (area == null) return null;
  if (type === "flat") return area < 40 ? "<40" : area < 60 ? "40-59" : area < 80 ? "60-79" : area < 120 ? "80-119" : "120+";
  if (type === "house") return area < 100 ? "<100" : area < 150 ? "100-149" : area < 220 ? "150-219" : "220+";
  return null;
}
const BUCKET_LABEL = {
  "<40": "do 40 m²", "40-59": "40–59 m²", "60-79": "60–79 m²", "80-119": "80–119 m²", "120+": "od 120 m²",
  "<100": "do 100 m²", "100-149": "100–149 m²", "150-219": "150–219 m²", "220+": "od 220 m²",
};

function ppmOf(l) {
  if (l.price_per_m2 != null) return l.price_per_m2;
  return l.price != null && l.area ? l.price / l.area : null;
}

function benchOf(l) {
  const stats = state.rcnstats;
  const ppm = ppmOf(l);
  if (!stats || ppm == null || ppm < 500 || ppm > 40000) return null;
  const town = stats.towns[foldTown(normLoc(l.locality))];
  const bucket = bucketOf(l.type, l.area);
  if (!town || !bucket) return null;
  const b = town[l.type] && town[l.type][bucket] && town[l.type][bucket][l.development ? "p" : "w"];
  if (!b) return null;
  return { ...b, bucket, townName: town.name, gapPct: (ppm - b.med) / b.med * 100 };
}

function staleOf(locality) {
  if (!state.stale || !locality) return null;
  return state.stale.get(foldTown(normLoc(locality))) || null;
}

function gapStatOf(l) {
  const stats = state.rcnstats;
  if (!stats) return null;
  const town = stats.towns[foldTown(normLoc(l.locality))];
  if (town && town.gap) return { ...town.gap, where: town.name };
  const g = stats.gap && (stats.gap[l.type] || stats.gap.all);
  return g ? { ...g, where: null } : null;
}

function cutOf(l) {
  if (l._cut === undefined) l._cut = RentgenWorth.cleanCut(l);
  return l._cut;
}

const cutPercent = (l) => (cutOf(l) || { pct: 0 }).pct;

function createdTs(l) {
  if (l._ts === undefined) {
    const c = l.created || l.first_seen || l.delisted || "";
    const t = Date.parse(c.includes(" ") ? c.replace(" ", "T") : c);
    l._ts = Number.isFinite(t) ? t : 0;
  }
  return l._ts;
}

const sorters = {
  newest: (a, b) => createdTs(b) - createdTs(a),
  discount: (a, b) => cutPercent(b) - cutPercent(a),
  price_asc: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
  price_desc: (a, b) => (b.price ?? -Infinity) - (a.price ?? -Infinity),
  ppm_asc: (a, b) => (ppmOf(a) ?? Infinity) - (ppmOf(b) ?? Infinity),
  area_desc: (a, b) => (b.area ?? -Infinity) - (a.area ?? -Infinity),
};
