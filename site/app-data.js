"use strict";

let archiveRequest = null;
async function loadArchive() {
  if (state.archive) return state.archive;
  if (!archiveRequest) {
    archiveRequest = (async () => {
      const response = await fetch(`${DATA}/archive.json${state.archiveInfo ? state.v || "" : ""}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.json();
      const rows = RentgenPayload.decode(raw);
      if (Array.isArray(raw)) {
        if (state.archiveInfo) throw new Error("Archive publication mismatch");
        for (const l of rows) l._full = true;
      } else {
        if (state.archiveInfo && rows.length !== state.archiveInfo.count)
          throw new Error("Archive count mismatch");
        const keys = new Set(rows.map(l => l.detail_key));
        if (keys.size !== rows.length || rows.some(l => typeof l.detail_key !== "string" || !l.detail_key))
          throw new Error("Invalid archive detail keys");
      }
      state.archiveByKey = new Map(rows.filter(l => l.detail_key).map(l => [l.detail_key, l]));
      state.archive = rows;
      return rows;
    })().finally(() => { archiveRequest = null; });
  }
  return archiveRequest;
}

function hash32(text) {
  let h = 0x811c9dc5 | 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const shardOf = (key, shards) => hash32(key) % shards;

function listingOf(element) {
  const { detail, href } = element.dataset;
  if (detail) return (state.archiveByKey && state.archiveByKey.get(detail)) || null;
  const rows = inArchive() && state.archive ? state.archive : null;
  return (rows && rows.find((l) => l.url === href)) || (state.byUrl && state.byUrl.get(href)) || null;
}

const shardCache = new Map();
async function loadDetails(l) {
  const key = l.detail_key || l.url;
  if (l._full || !key) return l;
  const namespace = l.detail_key ? "a" : "d";
  const n = l.detail_key ? (state.archiveInfo?.shards || state.shards || 64) : state.shards || 64;
  const s = shardOf(key, n), cacheKey = `${namespace}/${s}`;
  if (!shardCache.has(cacheKey)) {
    const request = fetch(`${DATA}/${namespace}/${String(s).padStart(2, "0")}.json${state.v || ""}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }).catch((error) => {
        if (shardCache.get(cacheKey) === request) shardCache.delete(cacheKey);
        throw error;
      });
    shardCache.set(cacheKey, request);
  }
  const request = shardCache.get(cacheKey);
  const shard = await request;
  const detail = shard && !Array.isArray(shard) && shard[key];
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) {
    if (shardCache.get(cacheKey) === request) shardCache.delete(cacheKey);
    throw new Error("Missing listing details");
  }
  Object.assign(l, detail);
  l._full = true;
  return l;
}
