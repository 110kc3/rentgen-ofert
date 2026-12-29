"use strict";

(function expose(root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RentgenSync = api;
}(typeof globalThis !== "undefined" ? globalThis : this, (root) => {
  const STATE_KEY = "rentgen.sync.v1";
  const SECRET = /^[A-Za-z0-9_-]{43}$/;
  const MAX_ATTEMPTS = 4;
  const MAX_SEEN_KEYS = 6000;
  const COLLECTIONS = ["items", "searches"];
  const encoder = new TextEncoder();
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const emptyDocument = () => ({ v: 1, items: [], searches: [] });

  class SyncError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  function toBase64Url(bytes) {
    let binary = "";
    for (let start = 0; start < bytes.length; start += 8192)
      binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(text) {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  const toHex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const newSecret = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

  async function deriveCredentials(secret) {
    const material = await crypto.subtle.importKey("raw", fromBase64Url(secret), "HKDF", false, ["deriveBits"]);
    const derive = async (purpose) => new Uint8Array(await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: encoder.encode(`rentgen-sync-v1 ${purpose}`) },
      material, 256));
    const [id, token, key] = await Promise.all(["list", "token", "encryption"].map(derive));
    return {
      id: toHex(id),
      token: toHex(token),
      key: await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]),
    };
  }

  async function encryptDocument(document, { key, id }) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(id) }, key, encoder.encode(JSON.stringify(document))));
    const packed = new Uint8Array(iv.length + sealed.length);
    packed.set(iv);
    packed.set(sealed, iv.length);
    return toBase64Url(packed);
  }

  async function decryptDocument(data, { key, id }) {
    try {
      const packed = fromBase64Url(data);
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: packed.subarray(0, 12), additionalData: encoder.encode(id) }, key, packed.subarray(12));
      const document = JSON.parse(new TextDecoder().decode(plain));
      if (document.v !== 1 || !COLLECTIONS.every((name) => Array.isArray(document[name]))) throw new Error("shape");
      return document;
    } catch {
      throw new SyncError("damaged");
    }
  }

  function mergeKeys(localKeys, remoteKeys) {
    return [...new Set([...(localKeys || []), ...(remoteKeys || [])])].slice(0, MAX_SEEN_KEYS);
  }

  function mergeEntry(base, local, remote) {
    const merged = { ...remote };
    for (const field of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const localChanged = !same(local[field], base ? base[field] : undefined);
      const remoteChanged = !same(remote[field], base ? base[field] : undefined);
      if (field === "keys" && localChanged && remoteChanged) merged.keys = mergeKeys(local.keys, remote.keys);
      else if (localChanged && field in local) merged[field] = local[field];
      else if (localChanged) delete merged[field];
    }
    return merged;
  }

  function mergeCollection(base, local, remote) {
    const index = (entries) => new Map(entries.map((entry) => [entry.id, entry]));
    const [baseById, localById, remoteById] = [base, local, remote].map(index);
    const merged = [];
    for (const id of new Set([...localById.keys(), ...remoteById.keys()])) {
      const [before, mine, theirs] = [baseById.get(id), localById.get(id), remoteById.get(id)];
      if (mine && theirs) merged.push(same(mine, theirs) ? mine : mergeEntry(before, mine, theirs));
      else if (!before || !same(mine || theirs, before)) merged.push(mine || theirs);
    }
    return merged;
  }

  function mergeDocuments(base, local, remote) {
    const merged = emptyDocument();
    for (const name of COLLECTIONS) merged[name] = mergeCollection(base[name], local[name], remote[name]);
    return merged;
  }

  function withKnownCollections(local, ancestor) {
    return { ...local, ...Object.fromEntries(COLLECTIONS.map((name) => [name, local[name] || ancestor[name]])) };
  }

  const isIncomplete = (document) => COLLECTIONS.some((name) => !document[name]);
  const byId = (entries) => [...entries].sort((left, right) => (left.id < right.id ? -1 : 1))
    .map((entry) => Object.fromEntries(Object.entries(entry).sort(([left], [right]) => (left < right ? -1 : 1))));
  const sameDocuments = (left, right) => COLLECTIONS.every((name) => same(byId(left[name]), byId(right[name])));

  function secretFromHash(hash) {
    const secret = new URLSearchParams(String(hash || "").replace(/^#/, "")).get("sync");
    return secret && SECRET.test(secret) ? secret : null;
  }

  function createClient({ endpoint, storage, readDocument, writeDocument, fetch: request, onStatus = () => {} }) {
    let running = null;
    let again = false;

    function loadState() {
      try {
        const state = JSON.parse(storage.getItem(STATE_KEY));
        return state && state.v === 1 && SECRET.test(state.secret) ? state : null;
      } catch {
        return null;
      }
    }

    function saveState(state) {
      try {
        storage.setItem(STATE_KEY, JSON.stringify(state));
      } catch {
        throw new SyncError("storage");
      }
    }

    async function call(method, credentials, body) {
      let response;
      try {
        response = await request(`${endpoint}/v1/lists/${credentials.id}`, {
          method,
          cache: "no-store",
          referrerPolicy: "no-referrer",
          headers: { Authorization: `Bearer ${credentials.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        throw new SyncError("offline");
      }
      if (response.status === 204) return { status: 204 };
      if (![200, 404, 409].includes(response.status))
        throw new SyncError({ 413: "too-large", 429: "busy" }[response.status] || "unavailable");
      return { status: response.status, body: await response.json() };
    }

    function assertStillConnected(secret) {
      const state = loadState();
      if (!state || state.secret !== secret) throw new SyncError("disconnected");
    }

    async function exchange(state) {
      const credentials = await deriveCredentials(state.secret);
      let answer = await call("GET", credentials);
      if (answer.status === 404) throw new SyncError("missing");
      let ancestor = state.base;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const remote = await decryptDocument(answer.body.data, credentials);
        const version = answer.body.version;
        assertStillConnected(state.secret);
        const stored = readDocument();
        const local = withKnownCollections(stored, ancestor);
        const merged = mergeDocuments(ancestor, local, remote);
        if ((isIncomplete(stored) || !sameDocuments(local, merged)) && !writeDocument(merged)) throw new SyncError("storage");
        ancestor = remote;
        saveState({ ...state, base: ancestor });
        if (!sameDocuments(remote, merged)) {
          answer = await call("PUT", credentials, { base: version, data: await encryptDocument(merged, credentials) });
          if (answer.status === 404) throw new SyncError("missing");
          if (answer.status === 409) continue;
        }
        assertStillConnected(state.secret);
        saveState({ ...state, base: merged, at: Date.now() });
        return;
      }
      throw new SyncError("busy");
    }

    const exclusively = (task) => (root.navigator && root.navigator.locks
      ? root.navigator.locks.request("rentgen-sync", task) : task());

    async function runOnce() {
      const state = loadState();
      if (!state) return false;
      onStatus({ state: "running" });
      try {
        await exclusively(() => exchange(loadState() || state));
        onStatus({ state: "done", at: Date.now() });
        return true;
      } catch (error) {
        onStatus({ state: "error", code: error.code || "unavailable" });
        return false;
      }
    }

    function sync() {
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        let result;
        do {
          again = false;
          result = await runOnce();
        } while (again && result);
        return result;
      })().finally(() => { running = null; });
      return running;
    }

    async function create() {
      const secret = newSecret();
      const credentials = await deriveCredentials(secret);
      const local = withKnownCollections(readDocument(), emptyDocument());
      const answer = await call("PUT", credentials, { base: 0, data: await encryptDocument(local, credentials) });
      if (answer.status !== 200) throw new SyncError("unavailable");
      saveState({ v: 1, secret, base: local, at: Date.now() });
      return secret;
    }

    async function join(secret) {
      if (!SECRET.test(secret)) throw new SyncError("invalid");
      const previous = loadState();
      if (previous && previous.secret === secret) return sync();
      const answer = await call("GET", await deriveCredentials(secret));
      if (answer.status === 404) throw new SyncError("missing");
      saveState({ v: 1, secret, base: emptyDocument(), at: null });
      return sync();
    }

    function disconnect() {
      try {
        storage.removeItem(STATE_KEY);
        return true;
      } catch {
        return false;
      }
    }

    async function removeEverywhere() {
      const state = loadState();
      if (!state) return false;
      await call("DELETE", await deriveCredentials(state.secret));
      return disconnect();
    }

    return { state: loadState, sync, create, join, disconnect, removeEverywhere };
  }

  return { createClient, mergeDocuments, secretFromHash, newSecret, SyncError };
}));
