"use strict";

function applyAnchorUi() {
  const group = $("#distance-group");
  if (!ANCHOR) {
    if (group) group.hidden = true;
    state.distance = "all";
    return;
  }
  const lab = $("#distance-label");
  if (lab) lab.textContent = `Odległość od ${anchorLabel()} (orientacyjnie)`;
}

function renderStats(meta) {
  if (!meta) { $("#stats").textContent = "Brak informacji o danych."; return; }
  $("#stats").innerHTML = [
    sourcesSummary(meta), archiveSummary(meta), saleGapSummary(), registerNotice(meta.rcn_health),
  ].filter(Boolean).join("");
}

function sourcesSummary(meta) {
  const health = (meta.coverage && meta.coverage.schema >= 2 && meta.coverage.by_source) || {};
  const sources = [...new Set([...Object.keys(meta.by_source || {}), ...Object.keys(health)])];
  const rows = sources.map((source) => {
    const count = Number((meta.by_source || {})[source] || 0);
    const status = health[source] ? ` (${healthLabel(health[source].status)})` : "";
    return `<li>${escapeHtml(label(source))}: ${PLN.format(count)}${escapeHtml(status)}</li>`;
  }).join("");
  const total = Number(meta.count || 0);
  const when = meta.updated ? new Date(meta.updated).toLocaleString("pl-PL", { dateStyle: "long", timeStyle: "short" }) : "brak daty";
  return `<p>${PLN.format(total)} ${pluralPl(total, "ogłoszenie", "ogłoszenia", "ogłoszeń")}, stan na ${escapeHtml(when)}. Jedno mieszkanie może być na kilku portalach:</p>
    <ul class="coverage-list">${rows}</ul>`;
}

function archiveSummary(meta) {
  if (!meta.archive) return "";
  const sold = meta.sold_confirmed
    ? ` Dla ${PLN.format(meta.sold_confirmed)} z nich znaleźliśmy pasujący akt notarialny sprzedaży.` : "";
  return `<p>W archiwum: ${PLN.format(meta.archive)}. To ogłoszenia, które zniknęły z portali.${sold}</p>`;
}

function saleGapSummary() {
  const gap = state.rcnstats && state.rcnstats.gap && state.rcnstats.gap.all;
  if (!gap) return "";
  const direction = gap.med_pct <= 0 ? "poniżej" : "powyżej";
  return `<p>Według aktów notarialnych (rejestr cen RCN) typowa cena sprzedaży jest ${Math.abs(gap.med_pct).toFixed(0)}% ${direction} ceny z ogłoszenia. Policzyliśmy to z ${PLN.format(gap.n)} sprzedaży.</p>`;
}

function registerNotice(health) {
  if (!health || health.status !== "degraded") return "";
  return `<p class="empty-warn">Nie udało się odświeżyć rejestru cen. Używamy aktów pobranych ${escapeHtml(dayMonth(health.fetched) || health.fetched)}.</p>`;
}

function healthLabel(status) {
  return ({ healthy: "komplet", partial: "część ogłoszeń", blocked: "portal zablokował odczyt",
            unknown: "brak danych" })[status] || "stan nieznany";
}

function buildSourceFilter() {
  const health = ((state.meta || {}).coverage || {}).by_source || {};
  const counts = (state.meta || {}).by_source || {};
  const published = [...new Set([...Object.keys(counts), ...Object.keys(health)])];
  const present = (published.length ? published : [...new Set(state.all.flatMap((l) => l.sources || [l.source]))])
    .filter(Boolean).sort((a, b) => label(a).localeCompare(label(b)));
  $("#source-seg").innerHTML =
    `<button type="button" data-val="all" class="active" aria-pressed="true">Wszystkie</button>` +
    present.map((source) => {
      const count = Number(counts[source] ?? (health[source] && health[source].current) ?? 0);
      return `<button type="button" data-val="${escapeHtml(source)}" aria-pressed="false"${count ? "" : " disabled"}>` +
        `${escapeHtml(label(source))}<span class="n">${count ? PLN.format(count) : "brak danych"}</span></button>`;
    }).join("");
}
