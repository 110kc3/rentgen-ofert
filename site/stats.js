"use strict";


const PLN = new Intl.NumberFormat("pl-PL");
const REGION = RentgenRegion.fromLocation(location, "stats");
let DATA = `data/${REGION}`;
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const COL = { ask: "var(--series-ask)", rcnW: "var(--series-secondary)", rcnP: "var(--series-primary)" };
const NAME = { ask: "ceny z ogłoszeń", rcnW: "akty notarialne, rynek wtórny", rcnP: "akty notarialne, rynek pierwotny" };

const state = { data: null, gap: null, town: "", type: "flat", range: "60" };

function showRegionMessage(title, body) {
  $("#stats-controls").hidden = true;
  $("#stats-body").innerHTML = `<div class="empty"><h2>${esc(title)}</h2>
    <p>${esc(body)}</p><p><button type="button" class="button" id="stats-retry">Spróbuj ponownie</button> <a class="button-quiet" href="./">Wybierz województwo</a></p></div>`;
  $("#stats-retry").addEventListener("click", () => location.reload());
}

function wireRegionSelect(entries) {
  const select = $("#region-select");
  if (!select) return;
  select.replaceChildren(...entries.map((entry) => {
    const option = document.createElement("option");
    option.value = entry.slug;
    option.textContent = entry.label + (entry.published ? "" : " (brak danych)");
    option.selected = entry.slug === REGION;
    return option;
  }));
  select.addEventListener("change", () => {
    location.href = RentgenRegion.pageUrl(
      select.value, "stats", document.baseURI);
  });
}

async function boot() {
  let regional;
  try {
    const response = await fetch("data/regions.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const catalog = await response.json();
    regional = (catalog.regions || []).find((entry) => entry.slug === REGION);
    if (!regional) {
      showRegionMessage("Nieznane województwo",
        `Nie znamy województwa „${REGION}”.`);
      return;
    }
    wireRegionSelect(catalog.regions || []);
    const listingLink = document.querySelector("a.backlink");
    if (listingLink) listingLink.href = RentgenRegion.pageUrl(
      REGION, "listings", document.baseURI);
    if (!regional.published) {
      showRegionMessage("Nie mamy jeszcze tych statystyk",
        `Nie zbieramy jeszcze ofert: ${regional.label}.`);
      return;
    }
  } catch (e) {
    showRegionMessage("Nie udało się wczytać listy województw",
      "Spróbuj ponownie za chwilę lub wróć do strony głównej.");
    return;
  }

  try {
    const storage = await RentgenStorage.resolve(regional, document.baseURI);
    DATA = storage.data;
    const [data, rcnstats] = await Promise.all([
      fetch(`${DATA}/stats.json`, { cache: "no-store" }).then((r) => r.json()),
      fetch(`${DATA}/rcnstats.json`, { cache: "no-store" }).then((r) => r.json()).catch(() => null),
    ]);
    state.data = data;
    state.gap = rcnstats && rcnstats.gap ? rcnstats.gap : null;
    state.stale = (rcnstats && rcnstats.stale) || [];
  } catch (e) {
    showRegionMessage("Nie udało się wczytać statystyk",
      `Nie możemy teraz odczytać danych: ${regional.label}.`);
    return;
  }
  $("#stats").innerHTML = `Dane z ${esc(state.data.built || "—")}. Ogłoszenia liczymy co tydzień, akty notarialne co miesiąc.`;
  if (state.data.rcn_health && state.data.rcn_health.status === "degraded") {
    $("#stats").innerHTML += ` <span class="stats-stale">Ostatnie pobranie aktów się nie udało. Używamy danych z ${esc(state.data.rcn_health.fetched)}.</span>`;
  }
  const towns = Object.keys(state.data.weekly.towns || {});
  $("#town").innerHTML = `<option value="">Całe województwo</option>` +
    towns.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
  $("#town").addEventListener("change", (e) => { state.town = e.target.value; render(); });
  document.querySelectorAll(".seg").forEach((seg) => {
    seg.addEventListener("click", (ev) => {
      const btn = ev.target.closest("button");
      if (!btn) return;
      seg.querySelectorAll("button").forEach((b) => { b.classList.toggle("active", b === btn); b.setAttribute("aria-pressed", String(b === btn)); });
      state[seg.dataset.key] = btn.dataset.val;
      render();
    });
  });
  render();
  followWidth();
}

function followWidth() {
  let width = document.documentElement.clientWidth;
  let timer;
  window.addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (document.documentElement.clientWidth === width) return;
      width = document.documentElement.clientWidth;
      render();
    }, 150);
  });
}

const last = (arr) => { for (let i = (arr || []).length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };

function weeklySel() {
  const w = state.data.weekly;
  const pool = state.town ? (w.towns[state.town] || {})[state.type] : w.global[state.type];
  return { weeks: w.weeks, s: pool || null, full: !state.town ? w.global[state.type] : null };
}

function askMonthly() {
  const { weeks, s } = weeklySel();
  if (!s) return {};
  const by = {};
  weeks.forEach((wk, i) => {
    if (s.med[i] != null) (by[wk.slice(0, 7)] = by[wk.slice(0, 7)] || []).push(s.med[i]);
  });
  const out = {};
  for (const m in by) {
    const v = by[m].sort((a, b) => a - b);
    out[m] = Math.round(v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2);
  }
  return out;
}

function rcnSel() {
  const r = state.data.rcn;
  if (!r.months || !r.months.length) return { months: [], w: null, p: null };
  if (state.town) {
    const t = r.towns[state.town];
    return { months: r.months, w: t ? t.w : null, p: null };
  }
  return { months: r.months, w: r.global.w, p: r.global.p };
}


const H = 260, PAD = { l: 62, r: 14, t: 24, b: 28 };
const widthOf = (el) => Math.max(240, Math.round(el.getBoundingClientRect().width - parseFloat(getComputedStyle(el).paddingLeft) * 2));

function yScale(vals, int) {
  const v = vals.filter((x) => x != null);
  if (!v.length) return null;
  let lo = Math.min(...v), hi = Math.max(...v);
  if (lo === hi) { lo -= 1; hi += 1; }
  const span = hi - lo;
  lo = Math.max(0, lo - span * 0.08);
  hi += span * 0.08;
  let step = niceStep((hi - lo) / 5);
  if (int) step = Math.max(1, Math.round(step));
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let t = lo; t <= hi + 1e-9; t += step) ticks.push(t);
  const y = (val) => PAD.t + (H - PAD.t - PAD.b) * (1 - (val - lo) / (hi - lo));
  return { y, ticks };
}

function niceStep(raw) {
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * mag) return m * mag;
  return 10 * mag;
}

const xScale = (n, width) => (i) => PAD.l + (n < 2 ? 0 : (width - PAD.l - PAD.r) * (i / (n - 1)));

function grid(sc, fmt, width) {
  return sc.ticks.map((t) =>
    `<line class="gridline" x1="${PAD.l}" x2="${width - PAD.r}" y1="${sc.y(t)}" y2="${sc.y(t)}"></line>` +
    `<text class="tick" x="${PAD.l - 6}" y="${sc.y(t) + 3}" text-anchor="end">${fmt(t)}</text>`).join("");
}

function xTicks(labels, x, width) {
  const spacing = Math.max(...labels.map((label) => String(label).length)) * 7.5 + 16;
  const every = Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor((width - PAD.l - PAD.r) / spacing))));
  return labels.map((label, i) => {
    if (i % every || x(i) + spacing / 2 - 8 > width) return "";
    return `<text class="tick" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(label)}</text>`;
  }).join("");
}

function linePath(values, sc, x) {
  let d = "", pen = false;
  values.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${sc.y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}


function fmtPLN(v) { return PLN.format(Math.round(v)); }

function lineChart(el, { title, sub, labels, series, unit, note, int }) {
  const visible = series.filter((s) => s.values && s.values.some((v) => v != null));
  const sc = yScale(visible.flatMap((s) => s.values), int);
  const width = widthOf(el);
  const x = xScale(labels.length, width);
  const legend = visible.length >= 2
    ? `<div class="legend">${visible.map((s) => `<span><span class="sw" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("")}</div>`
    : "";
  if (!sc) {
    el.innerHTML = `<div class="chart-h">${esc(title)}</div><div class="note">Brak danych dla tego wyboru.</div>`;
    return;
  }
  const paths = visible.map((s) =>
    `<path d="${linePath(s.values, sc, x)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>`).join("");
  el.innerHTML = `
    <div class="chart-h">${esc(title)}</div>
    ${sub ? `<div class="chart-sub">${esc(sub)}</div>` : ""}
    ${legend}
    <div class="plot">
      <svg viewBox="0 0 ${width} ${H}" role="img" aria-label="${esc(title)}">
        ${grid(sc, fmtPLN, width)}
        ${xTicks(labels, x, width)}
        ${paths}
        <line class="crosshair" y1="${PAD.t}" y2="${H - PAD.b}" x1="-9" x2="-9"></line>
        <rect class="hover" x="${PAD.l}" y="${PAD.t}" width="${width - PAD.l - PAD.r}" height="${H - PAD.t - PAD.b}" fill="transparent"></rect>
      </svg>
      <div class="tt" hidden></div>
    </div>
    ${note ? `<div class="note">${esc(note)}</div>` : ""}
    ${dataTable(labels, visible, unit)}`;
  wireLineHover(el, labels, visible, unit, width);
}

function wireLineHover(el, labels, series, unit, width) {
  const svg = el.querySelector("svg"), tt = el.querySelector(".tt");
  const cross = el.querySelector(".crosshair");
  const x = xScale(labels.length, width);
  svg.addEventListener("pointermove", (ev) => {
    const box = svg.getBoundingClientRect();
    const px = (ev.clientX - box.left) * (width / box.width);
    const i = Math.max(0, Math.min(labels.length - 1,
      Math.round((px - PAD.l) / ((width - PAD.l - PAD.r) / Math.max(1, labels.length - 1)))));
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
    const rows = series.map((s) => s.values[i] == null ? "" :
      `<div class="tt-r"><span><span class="sw" style="background:${s.color}"></span>${esc(s.short || s.name)}</span><span>${fmtPLN(s.values[i])}${unit ? " " + unit : ""}</span></div>`).join("");
    tt.innerHTML = `<div class="tt-t">${esc(labels[i])}</div>` + (rows || `<div class="tt-r"><span>Brak danych</span></div>`);
    tt.hidden = false;
    const ttw = tt.offsetWidth;
    const leftPx = (x(i) / width) * box.width;
    tt.style.left = Math.min(Math.max(4, leftPx + 10), box.width - ttw - 4) + "px";
    tt.style.top = "12px";
  });
  svg.addEventListener("pointerleave", () => { tt.hidden = true; cross.setAttribute("x1", -9); cross.setAttribute("x2", -9); });
}

function barChart(el, { title, labels, values, color, unit, heading }) {
  const sc = yScale([0, ...values], true);
  if (!sc) { el.innerHTML = ""; return; }
  const n = labels.length;
  const width = widthOf(el);
  const bw = Math.max(2, Math.min(40, (width - PAD.l - PAD.r) / n - 2));
  const x = (i) => PAD.l + (width - PAD.l - PAD.r) * ((i + 0.5) / n) - bw / 2;
  const y0 = sc.y(0);
  const bars = values.map((v, i) => {
    if (v == null) return "";
    const y = sc.y(v);
    const h = Math.max(0, y0 - y);
    const r = Math.min(4, bw / 2, h);
    return `<path data-i="${i}" fill="${color}"
      d="M${x(i)},${y0} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z"></path>`;
  }).join("");
  el.innerHTML = `
    ${heading ? `<div class="m-h">${esc(heading)}</div>` : ""}
    ${title ? `<div class="chart-h">${esc(title)}</div>` : ""}
    <div class="plot">
      <svg viewBox="0 0 ${width} ${H}" role="img" aria-label="${esc(title || heading)}">
        ${grid(sc, (v) => PLN.format(v), width)}
        ${xTicks(labels, (i) => x(i) + bw / 2, width)}
        ${bars}
        <line class="axisline" x1="${PAD.l}" x2="${width - PAD.r}" y1="${y0}" y2="${y0}"></line>
      </svg>
      <div class="tt" hidden></div>
    </div>`;
  const svg = el.querySelector("svg"), tt = el.querySelector(".tt");
  svg.addEventListener("pointermove", (ev) => {
    const p = ev.target.closest("path[data-i]");
    if (!p) { tt.hidden = true; return; }
    const i = +p.dataset.i;
    const box = svg.getBoundingClientRect();
    tt.innerHTML = `<div class="tt-t">${esc(labels[i])}</div><div class="tt-r"><span>${esc(heading || title || "")}</span><span>${PLN.format(values[i])}${unit ? " " + unit : ""}</span></div>`;
    tt.hidden = false;
    tt.style.left = Math.min((x(i) / width) * box.width + 8, box.width - tt.offsetWidth - 4) + "px";
    tt.style.top = "10px";
  });
  svg.addEventListener("pointerleave", () => { tt.hidden = true; });
}

function dataTable(labels, series, unit) {
  const head = `<tr><th>Okres</th>${series.map((s) => `<th>${esc(s.short || s.name)}${unit ? ` [${unit}]` : ""}</th>`).join("")}</tr>`;
  const rows = labels.map((l, i) =>
    `<tr><td>${esc(l)}</td>${series.map((s) => `<td>${s.values[i] != null ? PLN.format(s.values[i]) : "—"}</td>`).join("")}</tr>`).join("");
  return `<details class="dtable"><summary>Tabela danych</summary>
    <div class="dtable-wrap" tabindex="0" role="region" aria-label="Tabela danych"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div></details>`;
}


function tiles() {
  const { s } = weeklySel();
  const rcn = rcnSel();
  const t = [];
  const scope = state.town || "całe województwo";
  const typeLabel = state.type === "flat" ? "mieszkania" : "domy";
  if (s) {
    t.push({ v: PLN.format(last(s.active) ?? 0), l: `aktywne oferty, ${typeLabel}`, d: scope });
    const med = last(s.med);
    if (med) t.push({ v: PLN.format(med) + " zł/m²", l: "typowa cena z ogłoszeń (mediana)", d: `${typeLabel}, ${scope}` });
  }
  if (rcn.w) {
    const med = last(rcn.w.med);
    if (med) t.push({ v: PLN.format(med) + " zł/m²", l: "typowa cena z aktów, rynek wtórny", d: `mieszkania, ${scope}` });
  }
  const cs = state.data.cut_share && state.data.cut_share[state.type];
  if (cs != null) t.push({ v: (cs * 100).toFixed(0) + "%", l: "ofert z obniżką ceny", d: `${typeLabel}, całe województwo` });
  const g = state.gap && state.gap.all;
  if (g && g.n) t.push({ v: (g.med_pct > 0 ? "+" : "") + g.med_pct.toFixed(0) + "%", l: "cena z aktu wobec ostatniej ceny z ogłoszenia", d: `mediana, liczba sprzedaży: ${PLN.format(g.n)}${g.med_days ? `, sprzedaż po około ${g.med_days} dniach` : ""}` });
  $("#tiles").innerHTML = t.map((x) =>
    `<div class="tile"><div class="v">${x.v}</div><div class="l">${esc(x.l)}</div><div class="d">${esc(x.d)}</div></div>`).join("");
}

function priceChart() {
  const rcn = rcnSel();
  const ask = askMonthly();
  let months = rcn.months;
  if (!months.length) months = Object.keys(ask).sort();
  if (state.range !== "all") months = months.slice(-Number(state.range));
  const series = [];
  if (state.type === "flat") {
    if (rcn.w) series.push({ name: NAME.rcnW, short: "akty, wtórny", color: COL.rcnW, values: months.map((m, i) => rcn.w.med[rcn.months.indexOf(m)] ?? null) });
    if (rcn.p) series.push({ name: NAME.rcnP, short: "akty, pierwotny", color: COL.rcnP, values: months.map((m) => rcn.p.med[rcn.months.indexOf(m)] ?? null) });
  }
  series.unshift({ name: NAME.ask, short: "ogłoszenia", color: COL.ask, values: months.map((m) => ask[m] ?? null) });
  const scope = state.town || "całe województwo";
  lineChart($("#c-prices"), {
    title: "Typowa cena za m²: ogłoszenia i akty notarialne",
    sub: `${scope} · mediana w miesiącu · akty dotyczą mieszkań`,
    labels: months, series, unit: "zł/m²",
    note: state.type === "house"
      ? "Dla domów nie mamy wiarygodnych cen z aktów, dlatego pokazujemy tylko ogłoszenia."
      : (state.town ? "Rynek pierwotny pokazujemy tylko dla całego województwa. Ostatnie miesiące mogą być puste, bo akty trafiają do rejestru z opóźnieniem." :
                      "Ostatnie miesiące mogą być puste, bo akty trafiają do rejestru z opóźnieniem.") + staleNote(),
  });
}

const foldTown = (s) => !s ? "" :
  s.replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFKD")
   .replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();

function staleNote() {
  const stale = state.stale || [];
  if (!stale.length) return "";
  if (state.town) {
    const key = foldTown(state.town);
    const s = stale.find((x) => x.town === key);
    return s
      ? ` ${state.town}: ostatni akt w rejestrze jest z ${s.last} (${s.lag} dni temu). Linia kończy się tam, bo powiat nie zgłosił nowszych transakcji.`
      : "";
  }
  const worst = stale.slice(0, 4).map((s) => `${s.name} (${s.last})`).join(", ");
  return ` Nie każdy powiat zgłasza akty na bieżąco. Najbardziej opóźnione: ${worst}${stale.length > 4 ? ` i ${stale.length - 4} inne` : ""}.`;
}

function withoutUncollectedWeeks(values) {
  const totals = state.data.weekly.global;
  const wasCollected = (week) => ["flat", "house"].some((type) => totals[type] && totals[type].active[week]);
  return values.map((value, week) => (wasCollected(week) ? value : null));
}

function supplyChart() {
  const w = state.data.weekly;
  const { s } = weeklySel();
  const scope = state.town || "całe województwo";
  lineChart($("#c-supply"), {
    title: "Liczba ofert tydzień po tygodniu",
    sub: `${scope} · ${state.type === "flat" ? "mieszkania" : "domy"} · każdą nieruchomość liczymy raz`,
    labels: w.weeks, series: s ? [{ name: "aktywne oferty", short: "aktywne", color: COL.ask, values: withoutUncollectedWeeks(s.active) }] : [],
    unit: "", int: true,
  });
}

function flowCharts() {
  const w = state.data.weekly;
  const g = w.global[state.type];
  const el = $("#c-flow");
  el.innerHTML = `
    <div class="chart-h">Nowe, wycofane i tańsze oferty w tygodniu</div>
    <div class="chart-sub">całe województwo · ${state.type === "flat" ? "mieszkania" : "domy"}${state.town ? " (brak podziału na miejscowości)" : ""}</div>
    <div class="multi">
      <div id="f-new"></div><div id="f-gone"></div><div id="f-cuts"></div>
    </div>
    ${dataTable(w.weeks, [
      { short: "nowe", values: g.new }, { short: "wycofane", values: g.gone }, { short: "obniżki", values: g.cuts },
    ], "")}`;
  barChart($("#f-new"), { heading: "Nowe oferty", labels: w.weeks, values: g.new, color: COL.ask });
  barChart($("#f-gone"), { heading: "Wycofane (potwierdzone)", labels: w.weeks, values: g.gone, color: COL.rcnW });
  barChart($("#f-cuts"), { heading: "Obniżki ceny", labels: w.weeks, values: g.cuts, color: COL.rcnP });
}

function domChart() {
  const d = state.data.dom;
  const el = $("#c-dom");
  el.innerHTML = `
    <div class="chart-h">Ile dni oferta była na rynku, zanim zniknęła</div>
    <div class="chart-sub">całe województwo · oferty, które na pewno zniknęły z portali</div>
    <div id="dom-plot"></div>
    ${dataTable(d.buckets, [{ short: "liczba ofert", values: d.counts }], "")}`;
  barChart($("#dom-plot"), { heading: "", labels: d.buckets, values: d.counts, color: COL.ask });
}

function render() {
  tiles();
  priceChart();
  supplyChart();
  flowCharts();
  domChart();
}

boot();
