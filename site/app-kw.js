"use strict";

function syncKWButton() {
  const button = $("#kw-only");
  if (button) {
    button.setAttribute("aria-pressed", String(state.kwOnly));
  }
}

function kwBlock(l) {
  if (!kwLinks.size || !l.url) return "";
  const group = kwOf(l);
  const button = `<button type="button" class="button kw-attach">${group ? "Zmień KW" : "Powiąż KW"}</button>`;
  if (!group) return `<div class="kw-card">${button}</div>`;
  const record = group.records[0];
  const sources = group.records.map(r => `<a href="${escapeHtml(r.source.url)}" target="_blank" rel="noopener noreferrer">Źródło ${escapeHtml(r.source.document_date || "bez daty")}</a>`).join(" · ");
  return `<div class="kw-card"><strong>${record.register_type === "unit" ? "KW lokalu" : "KW gruntu domu"}:</strong>
    <code>${escapeHtml(record.kw_number)}</code><p>${sources}</p>
    <p class="kw-caveat">Powiązano ręcznie. Nie sprawdziliśmy aktualnej treści księgi.</p>
    ${button} <button type="button" class="button-quiet kw-unlink">Usuń powiązanie</button></div>`;
}

function wireKW() {
  const input = $("#kw-file"), dialog = $("#kw-dialog"), select = $("#kw-record"), confirmation = $("#kw-confirm-address");
  if (!input || !dialog) return;
  let generation = 0, target = null, choices = [];
  const close = () => { dialog.close(); target = null; choices = []; };
  const summary = () => { $("#kw-status").textContent = `Wczytane rekordy: ${kwLinks.size}. Powiązane oferty: ${kwLinks.linked}. Dane znikną po odświeżeniu.`; };
  const refresh = () => { summary(); if (state.kwOnly) render(); RentgenOffer.refresh(); };
  const showAllAfterKW = () => { if (state.kwOnly) { state.kwOnly = false; render(); } };
  $("#kw-only").addEventListener("click", () => {
    state.kwOnly = !state.kwOnly;
    if (state.kwOnly && !kwLinks.size) $("#kw-tools").open = true;
    render();
  });
  $("#kw-setup").addEventListener("click", () => { $("#kw-tools").open = true; input.click(); });
  input.addEventListener("change", async () => {
    const file = input.files[0]; if (!file) return;
    const current = ++generation;
    close(); kwLinks.clear(); $("#kw-clear").disabled = false; showAllAfterKW();
    $("#kw-status").textContent = "Odczytywanie pliku KW…";
    try {
      if (file.size > RentgenKW.MAX_BYTES) throw Error("Plik przekracza 4 MiB.");
      const body = await file.text(); if (current !== generation) return;
      kwLinks.load(JSON.parse(body));
      refresh();
    } catch (error) {
      if (current !== generation) return;
      kwLinks.clear(); RentgenOffer.refresh();
      $("#kw-status").textContent = `Nie wczytano pliku. ${error instanceof SyntaxError ? "Nieprawidłowy JSON." : error.message}`;
    } finally { if (current === generation) input.value = ""; }
  });
  $("#kw-clear").addEventListener("click", () => {
    generation++; close(); kwLinks.clear(); input.value = "";
    $("#kw-clear").disabled = true; showAllAfterKW(); refresh();
  });
  function preview() {
    confirmation.checked = false; $("#kw-save").disabled = true;
    const group = choices.find(g => g.id === select.value), area = $("#kw-evidence");
    area.replaceChildren();
    if (!group) { area.textContent = "Brak zgodnych rekordów dla rodzaju i miejscowości tej oferty. Sprzeczne numery dla jednego adresu wymagają wyjaśnienia w źródłach."; return; }
    for (const r of group.records) {
      const p = document.createElement("p"), link = document.createElement("a");
      link.href = r.source.url; link.target = "_blank"; link.rel = "noopener noreferrer";
      link.textContent = `Sprawdź źródło (publikacja: ${r.source.document_date || "brak daty"}, odczyt: ${r.source.observed_at.slice(0, 10)})`;
      p.append(link); area.append(p);
    }
  }
  select.addEventListener("change", preview);
  confirmation.addEventListener("change", () => { $("#kw-save").disabled = !confirmation.checked || !choices.some(g => g.id === select.value); });
  $("#kw-cancel").addEventListener("click", close);
  dialog.addEventListener("cancel", () => { target = null; choices = []; });
  $("#kw-save").addEventListener("click", () => {
    if (!target) return;
    try { kwLinks.attach(target, select.value, confirmation.checked); close(); refresh(); }
    catch (error) { $("#kw-evidence").textContent = error.message; }
  });
  document.addEventListener("click", event => {
    const attach = event.target.closest(".kw-attach"), remove = event.target.closest(".kw-unlink");
    if (!attach && !remove) return;
    event.stopPropagation();
    const holder = event.target.closest("[data-href]"), listing = holder && listingOf(holder);
    if (!listing) return;
    if (remove) { kwLinks.remove(kwListing(listing)); refresh(); return; }
    target = kwListing(listing); choices = kwLinks.choices(target);
    $("#kw-offer-title").textContent = listing.title || "Oferta bez tytułu";
    select.replaceChildren(...choices.map(group => {
      const r = group.records[0], a = r.address, option = document.createElement("option");
      option.value = group.id;
      option.textContent = `${a.city}, ${a.street} ${a.number}${a.unit ? "/" + a.unit : ""}, ${r.kw_number}`;
      return option;
    }));
    const current = kwOf(listing); if (current) select.value = current.id;
    preview(); dialog.showModal();
  });
}
