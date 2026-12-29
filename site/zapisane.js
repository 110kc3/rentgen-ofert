"use strict";

(() => {
  const PLN = new Intl.NumberFormat("pl-PL");
  const STATUS = { todo: "Do obejrzenia", viewed: "Obejrzane", rejected: "Odrzucone" };
  const TYPE = { flat: "Mieszkanie", house: "Dom" };
  const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
  const COMPARE_LIMIT = 4;
  const SAVE_FAILED = "Nie udało się zapisać w tej przeglądarce.";
  const NOTE_DELAY_MS = 500;
  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (value) => (value == null ? "—" : `${PLN.format(value)} zł`);

  let results = [];
  let checking = false;
  let checkFailed = false;
  let latestCheck = 0;
  let comparing = false;
  let regions = new Map();
  const chosen = new Set();
  const noteTimers = new Map();

  function pluralPl(count, one, few, many) {
    if (count === 1) return one;
    const lastDigit = count % 10, lastTwo = count % 100;
    return lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
  }

  function datePl(value) {
    const [year, month, day] = String(value || "").slice(0, 10).split("-").map(Number);
    if (!month) return "—";
    return `${day} ${MONTHS[month - 1]}${year === new Date().getFullYear() ? "" : ` ${year}`}`;
  }

  function savingHere(action) {
    const outcome = action();
    if (outcome === false) showMessage(SAVE_FAILED);
    return outcome !== false;
  }

  function showMessage(text, actionLabel, action) {
    const box = $("#saved-message");
    box.innerHTML = text ? `<div class="strip"><span>${escapeHtml(text)}</span>${actionLabel ? `<button type="button" class="button-quiet">${escapeHtml(actionLabel)}</button>` : ""}</div>` : "";
    if (action) box.querySelector("button").addEventListener("click", action);
  }

  const valueOf = (result, name) => result.item[name] ?? (result.current ? result.current[name] : null);
  const priceOf = (result) => (result.current && result.current.p != null ? result.current.p : result.item.price);
  const perMetreOf = (result) => {
    const price = priceOf(result), area = valueOf(result, "area");
    return price != null && area ? price / area : null;
  };

  function townOf(result) {
    const place = valueOf(result, "town");
    const region = regions.get(valueOf(result, "region"));
    const town = place && region && (region.districts || {})[place];
    return town ? `${town}, ${place}` : place;
  }

  function roomsText(count) {
    return count == null ? null : `${count}\u00a0${pluralPl(count, "pokój", "pokoje", "pokoi")}`;
  }

  function factsOf(result) {
    const area = valueOf(result, "area");
    return [TYPE[valueOf(result, "type")], area != null ? `${PLN.format(area)}\u00a0m²` : null,
      roomsText(valueOf(result, "rooms")), townOf(result)].filter(Boolean).join(" · ");
  }

  function offerAddress(result) {
    if (result.current) return result.current.href;
    if (!result.item.region || result.state !== "unchecked") return result.item.url;
    return `region/${result.item.region}/?o=${encodeURIComponent(result.item.url)}`;
  }

  function priceBlock(result) {
    const price = priceOf(result), saved = result.item.price, perMetre = perMetreOf(result);
    const comparison = saved != null && price !== saved
      ? `<p class="saved-price">w dniu zapisania ${money(saved)}</p>` : "";
    return `<p class="price">${price == null ? "Cena nieznana" : money(price)}${perMetre ? ` <span>${PLN.format(Math.round(perMetre))} zł/m²</span>` : ""}</p>${comparison}`;
  }

  function changeBlock(result) {
    const { id } = result.item;
    if (!result.changes.length) return "";
    return `<div class="item-changes"><p>${result.changes.map((change) => `<mark>${escapeHtml(change.text)}</mark>`).join(" ")}</p>
        <button type="button" class="button-quiet" data-action="acknowledge" data-id="${escapeHtml(id)}">Oznacz jako przejrzane</button></div>`;
  }

  function steadyState(result) {
    if (result.changes.length) return "";
    const steady = result.notice || { gone: "Zniknęło z portali", sold: "Sprzedane według aktu notarialnego" }[result.state];
    return steady ? `<p class="item-state">${escapeHtml(steady)}</p>` : "";
  }

  function photoBlock(item) {
    return item.image
      ? `<div class="item-photo"><img src="${escapeHtml(item.image)}" loading="lazy" decoding="async" alt="Zdjęcie: ${escapeHtml(item.title || "zapisana oferta")}"></div>`
      : "";
  }

  function statusOptions(selected) {
    return Object.entries(STATUS).map(([value, text]) =>
      `<option value="${value}"${value === selected ? " selected" : ""}>${text}</option>`).join("");
  }

  const noteOf = (item) => (noteTimers.has(item.id) ? noteTimers.get(item.id).text : item.note);

  function itemHtml(result, index) {
    const { item } = result;
    const note = noteOf(item);
    const id = escapeHtml(item.id), title = escapeHtml(item.title || valueOf(result, "title") || "Ogłoszenie z portalu");
    return `<article class="saved-item${item.image ? "" : " no-photo"}" data-id="${id}" aria-labelledby="offer-title-${index}">
      ${changeBlock(result)}
      ${photoBlock(item)}
      <div class="item-main">
        ${steadyState(result)}
        ${priceBlock(result)}
        <h3 id="offer-title-${index}"><a href="${escapeHtml(offerAddress(result))}">${title}</a></h3>
        <p class="item-facts">${escapeHtml(factsOf(result))}</p>
        <p class="item-date">Zapisane ${escapeHtml(datePl(item.savedAt))}${item.image ? "" : " · Bez zdjęcia"} · <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Ogłoszenie na portalu</a></p>
      </div>
      <div class="item-own">
        <div class="field"><label class="field-label" for="status-${index}">Status</label>
          <select id="status-${index}" data-field="status" data-id="${id}">${statusOptions(item.status)}</select></div>
        <div class="field item-note"><label class="field-label" for="note-${index}">Notatka</label>
          <textarea id="note-${index}" data-field="note" data-id="${id}" rows="${note ? 2 : 1}" maxlength="2000">${escapeHtml(note)}</textarea></div>
        <div class="item-actions">
          <label class="compare-choice"><input type="checkbox" data-field="compare" data-id="${id}"${chosen.has(item.id) ? " checked" : ""}> Porównaj</label>
          <button type="button" class="button-quiet" data-action="remove" data-id="${id}" aria-label="Usuń: ${title}">Usuń</button>
        </div>
      </div>
    </article>`;
  }

  function sectionHtml(title, group, offset) {
    return group.length ? `<section class="saved-group"><h2>${title}</h2>${group.map((result, index) => itemHtml(result, offset + index)).join("")}</section>` : "";
  }

  function emptyHtml() {
    return `<div class="empty"><h2>Nie masz jeszcze zapisanych ofert.</h2>
      <p>Wklej link z portalu albo zacznij od wyszukiwania.</p>
      <div class="actions"><a class="button button-primary" href="sprawdz.html">Wklej link</a><a class="button" href="./">Szukaj ofert</a></div></div>`;
  }

  function summaryText(changed) {
    if (!results.length) return "";
    const count = `${PLN.format(results.length)} ${pluralPl(results.length, "oferta", "oferty", "ofert")}`;
    if (checking) return `${count}. Sprawdzamy zmiany…`;
    if (checkFailed) return `${count}. Nie wiemy, czy coś się zmieniło.`;
    if (!changed) return `${count}. Nic się nie zmieniło od ostatniego przejrzenia.`;
    return `${count}. Zmienione od ostatniego razu: ${PLN.format(changed)}.`;
  }

  function renderOffers() {
    const changed = results.filter((result) => result.changes.length);
    const steady = results.filter((result) => !result.changes.length);
    const active = steady.filter((result) => result.item.status !== "rejected");
    const rejected = steady.filter((result) => result.item.status === "rejected");
    $("#saved-summary").textContent = summaryText(changed.length);
    $("#acknowledge-all").hidden = !changed.length;
    $("#export-list").hidden = !results.length && !RentgenSaved.searches().length;
    $("#saved-list").innerHTML = results.length
      ? sectionHtml("Co się zmieniło", changed, 0)
        + sectionHtml(changed.length ? "Bez zmian" : "Twoje oferty", active, changed.length)
        + sectionHtml("Odrzucone", rejected, changed.length + active.length)
      : emptyHtml();
    $("#saved-list").querySelectorAll(".item-photo img").forEach((image) => image.addEventListener("error", dropPhoto));
  }

  function dropPhoto(event) {
    const article = event.target.closest(".saved-item");
    article.classList.add("no-photo");
    article.querySelector(".item-date").insertAdjacentText("afterbegin", "Bez zdjęcia · ");
    event.target.closest(".item-photo").remove();
  }

  function searchHtml(search) {
    const region = regions.get(search.region);
    const address = `region/${search.region}/?f=${encodeURIComponent(JSON.stringify(search.snapshot))}`;
    return `<li class="saved-search">
      <div><h3><a href="${escapeHtml(address)}">${escapeHtml(search.label)}</a></h3>
        <p class="muted">${escapeHtml(region ? region.label : search.region)} · przejrzane ${escapeHtml(datePl(search.at))}</p></div>
      <div class="actions"><a class="button" href="${escapeHtml(address)}">Otwórz wyszukiwanie</a>
        <button type="button" class="button-quiet" data-remove-search="${escapeHtml(search.id)}" aria-label="Usuń wyszukiwanie: ${escapeHtml(search.label)}">Usuń</button></div>
    </li>`;
  }

  function renderSearches() {
    const searches = RentgenSaved.searches();
    $("#saved-searches").hidden = !searches.length;
    $("#saved-searches").innerHTML = `<h2 id="searches-title">Zapisane wyszukiwania</h2><ul>${searches.map(searchHtml).join("")}</ul>`;
  }

  function comparisonRows(selected) {
    return [
      ["Cena", (result) => money(priceOf(result))],
      ["Cena za m²", (result) => (perMetreOf(result) ? `${PLN.format(Math.round(perMetreOf(result)))} zł` : "—")],
      ["Metraż", (result) => (valueOf(result, "area") != null ? `${PLN.format(valueOf(result, "area"))} m²` : "—")],
      ["Pokoje", (result) => valueOf(result, "rooms") ?? "—"],
      ["Miejsce", (result) => townOf(result) || "—"],
      ["Na rynku od", (result) => datePl(result.current && result.current.firstSeen)],
      ["Status", (result) => STATUS[result.item.status]],
      ["Notatka", (result) => result.item.note || "—"],
    ].map(([name, read]) => `<tr><th scope="row">${name}</th>${selected.map((result) => `<td>${escapeHtml(read(result))}</td>`).join("")}</tr>`).join("");
  }

  function renderComparison() {
    const selected = results.filter((result) => chosen.has(result.item.id));
    if (selected.length < 2) comparing = false;
    $("#compare").hidden = !comparing;
    $("#compare").innerHTML = !comparing ? "" : `<div class="page-head"><h2 id="compare-title" tabindex="-1">Porównanie</h2><button type="button" class="button" id="compare-close">Zamknij porównanie</button></div>
      <div class="compare-scroll" tabindex="0" role="region" aria-label="Tabela porównania"><table>
        <thead><tr><td></td>${selected.map((result) => `<th scope="col"><a href="${escapeHtml(offerAddress(result))}">${escapeHtml(result.item.title || valueOf(result, "title") || "Ogłoszenie z portalu")}</a></th>`).join("")}</tr></thead>
        <tbody>${comparisonRows(selected)}</tbody></table></div>`;
    renderCompareBar(selected.length);
  }

  function renderCompareBar(count) {
    const bar = $("#compare-bar");
    bar.hidden = !count || comparing;
    document.body.classList.toggle("has-compare-bar", !bar.hidden);
    bar.innerHTML = `<div><span role="status">${count < 2 ? "Wybierz jeszcze jedną ofertę" : `Wybrano ${count} z ${COMPARE_LIMIT}`}</span>
      <button type="button" class="button-quiet" id="compare-clear">Wyczyść</button>
      <button type="button" class="button button-primary" id="compare-open"${count < 2 ? " disabled" : ""}>Porównaj</button></div>`;
  }

  function render() {
    renderOffers();
    renderSearches();
    renderComparison();
  }

  const unchecked = (item) => ({ item, changes: [], current: null, state: "unchecked", notice: null });

  function keepKnownResults() {
    const known = new Map(results.map((result) => [result.item.id, result]));
    results = RentgenSaved.list().map((item) => ({ ...(known.get(item.id) || unchecked(item)), item }))
      .sort((a, b) => b.item.savedAt.localeCompare(a.item.savedAt));
    chosen.forEach((id) => { if (!results.some((result) => result.item.id === id)) chosen.delete(id); });
  }

  async function checkChanges() {
    const request = ++latestCheck;
    keepKnownResults();
    checking = results.length > 0;
    checkFailed = false;
    renderKeepingFocus();
    if (!checking) return;
    try {
      const fresh = await RentgenSaved.refresh({ base: document.baseURI });
      if (request !== latestCheck) return;
      const latestItems = new Map(RentgenSaved.list().map((item) => [item.id, item]));
      results = fresh.filter((result) => latestItems.has(result.item.id))
        .map((result) => ({ ...result, item: latestItems.get(result.item.id) }));
    } catch (error) {
      if (request !== latestCheck) return;
      checkFailed = true;
      showMessage("Nie udało się sprawdzić zmian.", "Spróbuj ponownie", () => { showMessage(""); checkChanges(); });
    }
    checking = false;
    renderKeepingFocus();
  }

  function renderKeepingFocus() {
    const active = document.activeElement;
    const { id, field, action } = active.dataset || {};
    const typed = field === "note" ? { start: active.selectionStart, end: active.selectionEnd } : null;
    flushNotes();
    render();
    if (!id) return;
    const kind = field ? `[data-field="${field}"]` : `[data-action="${action}"]`;
    const target = $(`${kind}[data-id="${CSS.escape(id)}"]`);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (typed) target.setSelectionRange(typed.start, typed.end);
  }

  function refreshItem(id) {
    const item = RentgenSaved.list().find((entry) => entry.id === id);
    results = results.map((result) => (result.item.id === id && item ? { ...result, item } : result));
    return results.find((result) => result.item.id === id);
  }

  function saveNote(id) {
    const pending = noteTimers.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    if (savingHere(() => RentgenSaved.update(id, { note: pending.text }))) {
      noteTimers.delete(id);
      refreshItem(id);
    }
    renderComparison();
  }

  const flushNotes = () => [...noteTimers.keys()].forEach(saveNote);

  function scheduleNote(id, text) {
    clearTimeout((noteTimers.get(id) || {}).timer);
    noteTimers.set(id, { text, timer: setTimeout(() => saveNote(id), NOTE_DELAY_MS) });
  }

  function acknowledge(id) {
    flushNotes();
    if (!savingHere(() => RentgenSaved.acknowledge(id))) return;
    const items = new Map(RentgenSaved.list().map((item) => [item.id, item]));
    results = results.map((result) => (id === null || result.item.id === id
      ? { ...result, item: items.get(result.item.id) || result.item, changes: [] } : result));
    render();
    $("#content").focus({ preventScroll: true });
  }

  function removeOffer(id) {
    flushNotes();
    const found = results.find((result) => result.item.id === id);
    const removed = { ...found, item: { ...found.item, note: noteOf(found.item) } };
    if (!savingHere(() => RentgenSaved.remove(id))) return;
    noteTimers.delete(id);
    results = results.filter((result) => result.item.id !== id);
    chosen.delete(id);
    render();
    showMessage("Usunięto ofertę razem z notatką.", "Cofnij", () => undoRemoval(removed));
    $("#saved-message button").focus({ preventScroll: true });
    $("#saved-message").scrollIntoView({ block: "nearest" });
  }

  function undoRemoval(removed) {
    if (!savingHere(() => RentgenSaved.importText(JSON.stringify({ saved: [removed.item] })))) return;
    results = [removed, ...results];
    showMessage("");
    render();
    $("#content").focus({ preventScroll: true });
  }

  function chooseForComparison(checkbox) {
    const { id } = checkbox.dataset;
    if (checkbox.checked && chosen.size >= COMPARE_LIMIT) {
      checkbox.checked = false;
      $("#compare-bar [role=status]").textContent = `Porównasz najwyżej ${COMPARE_LIMIT} oferty`;
      return;
    }
    if (checkbox.checked) chosen.add(id); else chosen.delete(id);
    renderComparison();
  }

  function openComparison() {
    flushNotes();
    comparing = true;
    renderComparison();
    $("#compare-title").focus({ preventScroll: true });
    $("#compare").scrollIntoView({ block: "start" });
  }

  function closeComparison() {
    comparing = false;
    renderComparison();
    $("#compare-open").focus({ preventScroll: true });
  }

  function clearComparison() {
    chosen.clear();
    document.querySelectorAll('[data-field="compare"]').forEach((checkbox) => { checkbox.checked = false; });
    renderComparison();
    $("#content").focus({ preventScroll: true });
  }

  function downloadCopy() {
    flushNotes();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([RentgenSaved.exportText()], { type: "application/json" }));
    link.download = `rentgen-zapisane-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    $("#backup-status").textContent = "Kopia pobrana. Zawiera zapisane oferty, notatki i wyszukiwania.";
  }

  async function readCopy(input) {
    const [file] = input.files;
    if (!file) return;
    let outcome = { added: 0, rejected: 1 };
    try { outcome = RentgenSaved.importText(await file.text()); } catch (error) { outcome = { added: 0, rejected: 1 }; }
    input.value = "";
    $("#backup-status").textContent = importMessage(outcome);
    checkChanges();
  }

  function importMessage(outcome) {
    if (outcome === false) return SAVE_FAILED;
    if (!outcome.added && outcome.rejected) return "Nie dodaliśmy niczego. Ten plik nie zawiera poprawnej kopii listy.";
    const added = outcome.added ? `Dodane pozycje: ${outcome.added}.` : "Wszystko z tej kopii jest już na liście.";
    return outcome.rejected ? `${added} Pominięte, bo były uszkodzone: ${outcome.rejected}.` : added;
  }

  async function loadRegions() {
    try {
      const response = await fetch("data/regions.json", { cache: "no-cache" });
      const catalog = await response.json();
      regions = new Map((catalog.regions || []).map((region) => [region.slug, region]));
    } catch (error) { regions = new Map(); }
  }

  function handleListClick(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    if (button.dataset.action === "acknowledge") acknowledge(button.dataset.id);
    if (button.dataset.action === "remove") removeOffer(button.dataset.id);
  }

  function handleListChange(event) {
    const { field, id } = event.target.dataset;
    if (field === "compare") chooseForComparison(event.target);
    if (field === "note") saveNote(id);
    if (field === "status" && savingHere(() => RentgenSaved.update(id, { status: event.target.value }))) {
      refreshItem(id);
      renderComparison();
    }
  }

  function handleSearchClick(event) {
    const button = event.target.closest("[data-remove-search]");
    if (!button || !savingHere(() => RentgenSaved.removeSearch(button.dataset.removeSearch))) return;
    renderSearches();
    $("#content").focus({ preventScroll: true });
  }

  function wire() {
    $("#saved-list").addEventListener("click", handleListClick);
    $("#saved-list").addEventListener("change", handleListChange);
    $("#saved-list").addEventListener("input", (event) => {
      if (event.target.dataset.field === "note") scheduleNote(event.target.dataset.id, event.target.value);
    });
    $("#saved-searches").addEventListener("click", handleSearchClick);
    $("#acknowledge-all").addEventListener("click", () => acknowledge(null));
    $("#compare").addEventListener("click", (event) => { if (event.target.id === "compare-close") closeComparison(); });
    $("#compare-bar").addEventListener("click", (event) => {
      if (event.target.id === "compare-open") openComparison();
      if (event.target.id === "compare-clear") clearComparison();
    });
    $("#export-list").addEventListener("click", downloadCopy);
    $("#import-list").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", (event) => readCopy(event.target));
    window.addEventListener("pagehide", flushNotes);
    window.addEventListener("pageshow", (event) => { if (event.persisted) checkChanges(); });
    RentgenSaved.onChange(({ external }) => { if (external) checkChanges(); });
  }

  wire();
  if (!RentgenSaved.isWritable()) showMessage("Ta przeglądarka blokuje zapisywanie danych. Nie zapiszemy ofert ani notatek.");
  loadRegions().then(renderKeepingFocus);
  checkChanges();
})();
