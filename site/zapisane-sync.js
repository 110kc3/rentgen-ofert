"use strict";

(() => {
  const $ = (selector) => document.querySelector(selector);
  const sync = RentgenSyncClient;
  const ERRORS = {
    offline: "Brak połączenia. Lista jest bezpieczna w tej przeglądarce, spróbujemy ponownie później.",
    unavailable: "Synchronizacja jest teraz niedostępna. Lista jest bezpieczna w tej przeglądarce.",
    busy: "Zbyt wiele zmian naraz. Spróbuj ponownie za minutę.",
    "too-large": "Lista jest za duża do synchronizacji. Usuń część zapisanych wyszukiwań lub ofert.",
    missing: "Tej listy nie ma już na serwerze. Oferty w tej przeglądarce zostały. Rozłącz i utwórz nowy link.",
    damaged: "Nie udało się odczytać listy z serwera. Oferty w tej przeglądarce zostały bez zmian.",
    storage: "Nie udało się zapisać w tej przeglądarce. Zwolnij miejsce lub wyłącz tryb prywatny.",
  };
  const LOCAL_NOTE = "Lista jest tylko w tej przeglądarce. Wyczyszczenie danych przeglądarki ją usunie.";
  const SYNCED_NOTE = "Kopia w pliku przyda się, gdy zgubisz link do synchronizacji.";
  let invitedSecret = null;

  const linkFor = (secret) => new URL(`zapisane.html#sync=${secret}`, document.baseURI).href;
  const showStatus = (text) => { $("#sync-status").textContent = text; };
  const errorText = (code) => ERRORS[code] || ERRORS.unavailable;
  const timeText = (time) => new Date(time).toLocaleString("pl-PL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  function renderPanel() {
    const connected = Boolean(sync.state());
    $("#backup-note").textContent = connected ? SYNCED_NOTE : LOCAL_NOTE;
    $("#sync-panel").innerHTML = connected
      ? `<p>Ta przeglądarka jest połączona. Otwórz link na drugim urządzeniu, żeby mieć tam tę samą listę. <strong>Link działa jak hasło</strong>: kto go ma, może zobaczyć i zmienić listę.</p>
        <div class="actions">
          <button type="button" class="button button-primary" data-sync="copy">Kopiuj link</button>
          ${navigator.share ? '<button type="button" class="button" data-sync="share">Wyślij link</button>' : ""}
          <button type="button" class="button" data-sync="disconnect">Rozłącz tę przeglądarkę</button>
          <button type="button" class="button" data-sync="remove">Usuń listę z serwera</button>
        </div>`
      : `<p>Utwórz tajny link i otwórz go na drugim urządzeniu. Bez konta i bez adresu e-mail. Lista jest szyfrowana w przeglądarce, więc serwer nie może jej odczytać.</p>
        <div class="actions"><button type="button" class="button button-primary" data-sync="create">Utwórz link</button></div>`;
  }

  function renderInvitation() {
    const box = $("#sync-invitation");
    box.hidden = !invitedSecret;
    if (!invitedSecret) { box.innerHTML = ""; return; }
    const replaces = sync.state() ? " Ta przeglądarka przestanie używać dotychczasowego linku." : "";
    const joins = RentgenSaved.list().length || RentgenSaved.searches().length
      ? " Twoje oferty, notatki i wyszukiwania z tej przeglądarki dołączą do wspólnej listy." : "";
    box.innerHTML = `<h2 id="sync-invitation-title">Połączyć tę przeglądarkę ze wspólną listą?</h2>
      <p>Zgódź się tylko wtedy, gdy to Twój link albo ufasz osobie, od której go masz. Każdy, kto go ma, zobaczy tę listę.${joins}${replaces}</p>
      <div class="actions">
        <button type="button" class="button button-primary" data-sync="join">Połącz</button>
        <button type="button" class="button" data-sync="decline">Nie łącz</button>
      </div>`;
  }

  function readInvitation() {
    const secret = RentgenSync.secretFromHash(location.hash);
    if (!new URLSearchParams(location.hash.slice(1)).has("sync")) return;
    history.replaceState(null, "", location.pathname + location.search);
    if (!secret) { showStatus("Ten link do synchronizacji jest niepełny. Skopiuj go jeszcze raz."); return; }
    const state = sync.state();
    if (state && state.secret === secret) { showStatus("Ta przeglądarka jest już połączona z tą listą."); return; }
    invitedSecret = secret;
    renderInvitation();
    $("#sync-invitation button").focus();
  }

  async function copyLink() {
    const link = linkFor(sync.state().secret);
    try {
      await navigator.clipboard.writeText(link);
      showStatus("Link skopiowany. Otwórz go na drugim urządzeniu.");
    } catch {
      window.prompt("Skopiuj link:", link);
    }
  }

  async function shareLink() {
    try {
      await navigator.share({ url: linkFor(sync.state().secret) });
    } catch (error) {
      if (error.name !== "AbortError") await copyLink();
    }
  }

  async function createLink() {
    showStatus("Tworzymy link…");
    await sync.create();
    renderPanel();
    showStatus("Gotowe. Skopiuj link i otwórz go na drugim urządzeniu.");
    $('[data-sync="copy"]').focus();
  }

  async function joinList() {
    const secret = invitedSecret;
    showStatus("Łączymy…");
    await sync.join(secret);
    invitedSecret = null;
    renderInvitation();
    renderPanel();
    $("#content").focus({ preventScroll: true });
  }

  function decline() {
    invitedSecret = null;
    renderInvitation();
    $("#content").focus({ preventScroll: true });
  }

  function disconnect() {
    if (!window.confirm("Rozłączyć tę przeglądarkę? Oferty zostaną tutaj, ale zmiany nie będą już przechodzić między urządzeniami. Zachowaj link, jeśli chcesz połączyć się ponownie.")) return;
    showStatus(sync.disconnect() ? "Rozłączono. Oferty zostały w tej przeglądarce." : ERRORS.storage);
    renderPanel();
    $('[data-sync="create"]')?.focus();
  }

  async function removeFromServer() {
    if (!window.confirm("Usunąć listę z serwera? Synchronizacja przestanie działać na wszystkich urządzeniach. Oferty zostaną w każdej przeglądarce.")) return;
    await sync.removeEverywhere();
    renderPanel();
    showStatus("Usunięto listę z serwera. Oferty zostały w tej przeglądarce.");
    $('[data-sync="create"]')?.focus();
  }

  const ACTIONS = { create: createLink, copy: copyLink, share: shareLink, join: joinList, decline, disconnect, remove: removeFromServer };

  async function handleClick(event) {
    const button = event.target.closest("[data-sync]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      await ACTIONS[button.dataset.sync]();
    } catch (error) {
      showStatus(errorText(error.code));
    }
    button.disabled = false;
  }

  function reportStatus(status) {
    if (status.state === "running") showStatus("Synchronizujemy…");
    if (status.state === "done") showStatus(`Zsynchronizowano ${timeText(status.at)}.`);
    if (status.state === "error" && status.code !== "disconnected") showStatus(errorText(status.code));
  }

  document.querySelector("main").addEventListener("click", handleClick);
  window.addEventListener("hashchange", readInvitation);
  sync.onStatus(reportStatus);
  renderPanel();
  reportStatus(sync.status());
  readInvitation();
})();
