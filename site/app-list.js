"use strict";

async function fillCardDetails(cardEl) {
  const l = listingOf(cardEl);
  if (!l || l._full) return;
  let message = cardEl.querySelector(".detail-load-status");
  if (!message) {
    message = document.createElement("div");
    message.className = "detail-load-status";
    message.setAttribute("role", "status");
    cardEl.appendChild(message);
  }
  message.textContent = "Wczytujemy szczegóły…";
  try {
    await loadDetails(l);
  } catch (error) {
    message.innerHTML = 'Nie udało się wczytać szczegółów. <button type="button" class="button">Spróbuj ponownie</button>';
    message.querySelector("button").onclick = (event) => {
      event.stopPropagation();
      fillCardDetails(cardEl);
    };
    return;
  }
  message.remove();
  cardEl.querySelectorAll("details.offers .offers-body")
    .forEach((el) => { el.innerHTML = offersRows(l); });
  cardEl.querySelectorAll("details.tl .tl-body")
    .forEach((el) => { el.innerHTML = tlBody(l); });
  cardEl.querySelectorAll("details.nego .nego-body")
    .forEach((el) => { el.innerHTML = negoBody(l); });
  const ul = cardEl.querySelector(".pin-ul");
  if (ul && !ul.value && l.street) ul.value = l.street;
}

const CHUNK = 60;
const FIRST_CHUNK = 12;
const AUTO_CHUNKS = 5;
let view = [];
let rendered = 0;
let autoLimit = 0;
let moreObserver = null;
let renderRun = 0;

function appendChunk(size = CHUNK) {
  const sentinel = $("#more-sentinel");
  if (!sentinel || rendered >= view.length) return;
  const next = view.slice(rendered, rendered + size);
  rendered += next.length;
  sentinel.insertAdjacentHTML("beforebegin", next.map(card).join(""));
  sentinel.hidden = rendered >= view.length;
  if (!sentinel.hidden && rendered >= autoLimit) offerMoreCards(sentinel);
}

function offerMoreCards(sentinel) {
  sentinel.innerHTML = `<button type="button" class="button">Pokaż więcej (zostało ${PLN.format(view.length - rendered)})</button>`;
  sentinel.querySelector("button").onclick = () => {
    const firstNew = rendered;
    sentinel.innerHTML = "";
    autoLimit += CHUNK * AUTO_CHUNKS;
    appendChunk();
    watchSentinel();
    const link = $("#grid").children[firstNew]?.querySelector("a");
    if (link) link.focus({ preventScroll: true });
  };
}

function watchSentinel() {
  if (!moreObserver) {
    moreObserver = new IntersectionObserver((entries) => {
      const nearEnd = entries.some((e) => e.isIntersecting);
      if (!nearEnd || rendered >= Math.min(autoLimit, view.length)) return;
      appendChunk();
      watchSentinel();
    }, { rootMargin: "1500px" });
  }
  moreObserver.disconnect();
  const sentinel = $("#more-sentinel");
  if (sentinel) moreObserver.observe(sentinel);
}

function render() {
  const run = ++renderRun;
  syncKWButton();
  syncViewSwitch();
  syncLocalityLabel();
  renderChips();
  $("#pick-intro").hidden = true;
  const f = currentFilters();
  if (inArchive()) renderArchive(run, f);
  else if (state.pick) renderPicks(run, f);
  else {
    const matching = matchingRows(state.all, f);
    showResults({ leads: collapseGroups(matching), listings: matching.length, pool: state.all, f });
  }
}

function matchingRows(pool, f) {
  const sorter = inArchive() && state.sort === "newest"
    ? (a, b) => (b.delisted || "").localeCompare(a.delisted || "")
    : (sorters[state.sort] || sorters.newest);
  return pool.filter((l) => passes(l, f)).sort(sorter);
}

const collapseGroups = (rows) => (state.worth ? state.worth.collapse(rows) : rows);

function renderArchive(run, f) {
  if (state.archive) {
    const matching = matchingRows(state.archive, f);
    showResults({ leads: matching, listings: matching.length, pool: state.archive, f });
    return;
  }
  showWaiting("Wczytujemy archiwum…");
  loadArchive().then(() => { if (run === renderRun) render(); }).catch(() => {
    if (run === renderRun) showListFailure("Nie udało się wczytać archiwum.", "retry-archive");
  });
}

function renderPicks(run, f) {
  if (state.ranking) { showPicks(state.ranking, f); return; }
  if (!state.worth) { showListFailure("Nie udało się porównać ofert.", "retry-picks"); return; }
  showWaiting("Porównujemy ceny podobnych mieszkań…");
  state.worth.rank().then((ranking) => {
    state.ranking = ranking;
    if (run === renderRun) render();
  }).catch(() => {
    if (run === renderRun) showListFailure("Nie udało się porównać ofert.", "retry-picks");
  });
}

const PICKS_PER_TOWN = 3;

function showPicks(ranking, f) {
  const picks = ranking.map(({ lead }) => groupMembers(lead).find((l) => passes(l, f))).filter(Boolean);
  const limited = !state.localities.length && !state.onlyNew;
  const leads = limited ? firstPerTown(picks, PICKS_PER_TOWN) : picks;
  if (state.sort !== "newest") leads.sort(sorters[state.sort]);
  const intro = "Tańsze niż podobne ogłoszenia w pobliżu i nie droższe niż typowe ceny z aktów notarialnych (rejestr cen RCN). Sprawdź dlaczego: nie znamy stanu mieszkania ani stanu prawnego.";
  $("#pick-intro").hidden = !picks.length;
  $("#pick-intro").textContent = leads.length < picks.length
    ? `${intro} Bez wybranego miejsca pokazujemy najwyżej ${PICKS_PER_TOWN} z jednej miejscowości.` : intro;
  showResults({ leads, listings: picks.length, pool: ranking.map(({ lead }) => lead), f, tracked: picks });
}

function firstPerTown(rows, limit) {
  const used = new Map();
  return rows.filter((l) => {
    const town = foldTown(normLoc(l.locality));
    used.set(town, (used.get(town) || 0) + 1);
    return used.get(town) <= limit;
  });
}

function groupMembers(l) {
  const group = !inArchive() && state.worth && state.worth.groupOf(l);
  return group ? [l, ...group.members.filter((member) => member !== l)] : [l];
}

function stopList(html) {
  view = [];
  rendered = 0;
  if (moreObserver) moreObserver.disconnect();
  $("#save-search").hidden = true;
  $("#search-news").hidden = true;
  $("#grid").innerHTML = html;
  if (state.mapOn) updateMapMarkers();
}

function showWaiting(text) {
  stopList('<div class="skeleton-card" aria-hidden="true"></div>'.repeat(6));
  $("#grid").setAttribute("aria-busy", "true");
  $("#count").textContent = text;
  $("#filters-apply").textContent = "Pokaż oferty";
}

function showListFailure(text, retryId) {
  stopList(`<div class="empty" role="alert"><h2>${escapeHtml(text)}</h2><p>Sprawdź połączenie z internetem.</p>
    <button type="button" class="button button-primary" id="${retryId}">Spróbuj ponownie</button></div>`);
  $("#grid").setAttribute("aria-busy", "false");
  $("#count").textContent = "";
  $("#" + retryId).onclick = () => { render(); focusIfLost("#results"); };
}

function showResults({ leads, listings, pool, f, tracked = leads }) {
  view = trackSavedSearch(leads, tracked);
  rendered = 0;
  autoLimit = CHUNK * AUTO_CHUNKS;
  $("#count").textContent = state.onlyNew ? newResultSummary(view.length, leads.length) : resultSummary(leads.length, listings);
  const offered = state.pick ? leads.length : listings;
  $("#filters-apply").textContent = leads.length
    ? `Pokaż ${PLN.format(offered)} ${pluralPl(offered, "ofertę", "oferty", "ofert")}` : "Brak ofert";
  $("#grid").setAttribute("aria-busy", "false");
  $("#grid").innerHTML = view.length
    ? `<div id="more-sentinel" class="sentinel"></div>`
    : emptyMessage(pool, f);
  appendChunk(FIRST_CHUNK);
  watchSentinel();
  updateSegCounts(leads.length);
  if (state.mapOn) updateMapMarkers();
}

function resultSummary(results, listings) {
  const count = `${PLN.format(results)} ${pluralPl(results, "wynik", "wyniki", "wyników")}`;
  const total = results === listings ? ""
    : state.pick ? ` z ${PLN.format(listings)}`
    : ` z ${PLN.format(listings)} ogłoszeń`;
  const updated = dayMonth(state.meta && state.meta.updated);
  return `${count}${total}${updated ? ` · dane z ${updated}` : ""}`;
}

const newResultSummary = (fresh, results) =>
  `${PLN.format(fresh)} ${pluralPl(fresh, "nowy wynik", "nowe wyniki", "nowych wyników")} z ${PLN.format(results)}`;

const SEARCH_KEY_LIMIT = 3000;
const listingKey = (l) => hash32(RentgenSaved.keyOf(l.url));
const memberKeys = (l) => groupMembers(l).filter((member) => member.url).map(listingKey);

function cardKey(l) {
  const known = groupMembers(l).filter((member) => member.url);
  const oldest = known.reduce((best, member) => {
    const order = (member.first_seen || "").localeCompare(best.first_seen || "") || member.url.localeCompare(best.url);
    return order < 0 ? member : best;
  });
  return listingKey(oldest);
}

function searchKeys(rows) {
  const cards = rows.filter((l) => l.url);
  return [...new Set([...cards.map(cardKey), ...cards.flatMap(memberKeys)])]
    .slice(0, Math.max(SEARCH_KEY_LIMIT, cards.length));
}

function searchSnapshot() {
  const { sort, localities, ...rest } = snapshot();
  const chosen = Object.entries(rest).filter(([, value]) => value && value !== "all");
  return Object.fromEntries(localities.length ? [["localities", [...localities].sort()], ...chosen] : chosen);
}

function searchLabel() {
  const names = activeFilters().map((filter) => filter.label);
  if (state.pick) names.unshift("Warto sprawdzić");
  return names.length ? names.join(", ") : "Wszystkie oferty";
}

function newCards(search, rows) {
  const unseen = new Set(RentgenSaved.newKeys(search, rows.filter((l) => l.url).flatMap(memberKeys)));
  return rows.filter((l) => l.url && memberKeys(l).every((key) => unseen.has(key)));
}

function trackSavedSearch(leads, tracked) {
  const canSave = !inArchive() && !state.kwOnly && tracked.length > 0;
  const search = !inArchive() && !state.kwOnly && RentgenSaved.searchFor(REGION, searchSnapshot());
  $("#save-search").hidden = !canSave || Boolean(search);
  $("#save-search").onclick = () => saveCurrentSearch(tracked);
  $("#save-status").hidden = true;
  $("#search-news").hidden = !search;
  if (!search) { state.onlyNew = false; return leads; }
  const fresh = newCards(search, tracked);
  if (!fresh.length) state.onlyNew = false;
  showSearchNews(search, fresh, tracked);
  return state.onlyNew ? fresh : leads;
}

function showSearchNews(search, fresh, tracked) {
  const news = $("#search-news");
  if (!fresh.length) {
    news.innerHTML = `<span>Zapisane wyszukiwanie: nic nowego.</span> <a class="button-quiet" href="zapisane.html">Otwórz zapisane</a>`;
    return;
  }
  const count = `${PLN.format(fresh.length)} ${pluralPl(fresh.length, "nowa", "nowe", "nowych")} od ostatniego przejrzenia`;
  news.innerHTML = `<b>${count}</b>
    <button type="button" class="button-quiet" data-news="toggle">${state.onlyNew ? "Pokaż wszystkie" : "Pokaż tylko nowe"}</button>
    <button type="button" class="button-quiet" data-news="seen">Oznacz jako przejrzane</button>`;
  news.querySelector('[data-news="toggle"]').onclick = () => {
    state.onlyNew = !state.onlyNew;
    render();
    focusIfLost('#search-news [data-news="toggle"]');
  };
  news.querySelector('[data-news="seen"]').onclick = () => {
    if (RentgenSaved.acknowledgeSearch(search.id, searchKeys(tracked)) === false) { showSaveFailure(); return; }
    state.onlyNew = false;
    render();
    focusIfLost("#search-news a");
  };
}

function saveCurrentSearch(tracked) {
  if (tracked.length > SEARCH_KEY_LIMIT) {
    showSaveStatus(`Zapiszemy wyszukiwanie, które ma najwyżej ${PLN.format(SEARCH_KEY_LIMIT)} wyników. Zawęź filtry, na przykład wybierz miejsce.`);
    return;
  }
  const saved = RentgenSaved.saveSearch({
    region: REGION, snapshot: searchSnapshot(), label: searchLabel(), keys: searchKeys(tracked),
  });
  if (saved === false) { showSaveFailure(); return; }
  render();
  focusIfLost("#search-news a");
}

const showSaveFailure = () => showSaveStatus("Nie udało się zapisać w tej przeglądarce.");

function showSaveStatus(text) {
  $("#save-status").textContent = text;
  $("#save-status").hidden = false;
}
