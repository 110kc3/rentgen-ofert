"use strict";

(() => {
  const ENDPOINT = "https://rentgen-sync.110kc3.workers.dev";
  const EDIT_DELAY_MS = 1500;
  const listeners = new Set();
  let status = { state: "idle" };
  let timer = null;

  function browserStorage() {
    try { return window.localStorage; } catch { return null; }
  }

  const client = RentgenSync.createClient({
    endpoint: ENDPOINT,
    storage: {
      getItem: (key) => browserStorage().getItem(key),
      setItem: (key, value) => browserStorage().setItem(key, value),
      removeItem: (key) => browserStorage().removeItem(key),
    },
    readDocument: RentgenSaved.readDocument,
    writeDocument: RentgenSaved.replaceDocument,
    fetch: window.fetch.bind(window),
    onStatus: (next) => {
      status = next;
      listeners.forEach((listener) => listener(status));
    },
  });

  function syncSoon() {
    if (!client.state()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; client.sync(); }, EDIT_DELAY_MS);
  }

  function syncNowIfWaiting() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    client.sync();
  }

  RentgenSaved.onChange(({ external }) => { if (!external) syncSoon(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") syncNowIfWaiting();
    else if (client.state()) client.sync();
  });
  window.addEventListener("online", () => { if (client.state()) client.sync(); });

  window.RentgenSyncClient = {
    ...client,
    status: () => status,
    onStatus: (listener) => listeners.add(listener),
  };
  if (client.state()) client.sync();
})();
