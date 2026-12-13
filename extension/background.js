"use strict";

importScripts("lookup.js");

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

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!message || message.type !== "rentgen-lookup" || typeof message.url !== "string") return false;
  RentgenLookup.find(message.url, { base: SITE, fetcher: cachingFetch })
    .then((result) => reply({ ok: true, result: forContentScript(result) }))
    .catch(() => reply({ ok: false }));
  return true;
});

chrome.action.onClicked.addListener((tab) => {
  const target = new URL("sprawdz.html", SITE);
  if (tab && tab.url) target.searchParams.set("u", tab.url);
  chrome.tabs.create({ url: target.href });
});
