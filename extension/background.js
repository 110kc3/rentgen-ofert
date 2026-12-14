"use strict";

if (typeof RentgenLookup === "undefined") importScripts("lookup.js");

const SITE = "https://110kc3.github.io/rentgen-ofert/";
const MANIFEST_TTL_MS = 30 * 60 * 1000;
let cachedManifest = null;

async function cachingFetch(url, options) {
  const isManifest = url.endsWith("/lookup/manifest.json");
  if (isManifest && cachedManifest && Date.now() - cachedManifest.at < MANIFEST_TTL_MS)
    return { ok: true, status: 200, json: async () => cachedManifest.body };
  const response = await fetch(url, options);
  if (!isManifest || !response.ok) return response;
  const body = await response.json();
  cachedManifest = { at: Date.now(), body };
  return { ok: true, status: response.status, json: async () => body };
}

function forContentScript(result) {
  const manifest = result.manifest
    ? { regions: result.manifest.regions.map(({ slug, label, updated }) => ({ slug, label, updated })) }
    : null;
  return { status: result.status, matches: result.matches || [], manifest };
}

const BADGES = {
  found: { text: "✓", color: "#1a7f37", title: "Rentgen ofert: mamy historię tego ogłoszenia" },
  missing: { text: "–", color: "#6b7280", title: "Rentgen ofert: nie śledzimy tego ogłoszenia (region lub portal poza bazą)" },
};

function callActionIfSupported(method, details) {
  const action = chrome.action;
  if (!action || typeof action[method] !== "function") return;
  try {
    const pending = action[method](details);
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch (unsupportedOnThisBrowser) {}
}

function setBadge(tabId, status) {
  if (tabId == null) return;
  const badge = BADGES[status];
  callActionIfSupported("setBadgeText", { tabId, text: badge ? badge.text : "" });
  callActionIfSupported("setTitle", { tabId, title: badge ? badge.title : "Sprawdź to ogłoszenie w Rentgen ofert" });
  if (badge) callActionIfSupported("setBadgeBackgroundColor", { tabId, color: badge.color });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const tabId = sender.tab && sender.tab.id;
  if (message && message.type === "rentgen-clear") { setBadge(tabId, null); return false; }
  if (!message || message.type !== "rentgen-lookup" || typeof message.url !== "string") return false;
  RentgenLookup.find(message.url, { base: SITE, fetcher: cachingFetch })
    .then((result) => {
      setBadge(tabId, result.status);
      reply({ ok: true, result: forContentScript(result) });
    })
    .catch(() => { setBadge(tabId, null); reply({ ok: false }); });
  return true;
});

chrome.action.onClicked.addListener((tab) => {
  const target = new URL("sprawdz.html", SITE);
  if (tab && tab.url) target.searchParams.set("u", tab.url);
  chrome.tabs.create({ url: target.href });
});
