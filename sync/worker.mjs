const LIST_PATH = /^\/v1\/lists\/([0-9a-f]{64})$/;
const TOKEN_HEADER = /^Bearer ([0-9a-f]{64})$/;
const ENCRYPTED_DATA = /^[A-Za-z0-9_-]+$/;
const MAX_DATA_LENGTH = 1_500_000;
const MAX_BODY_LENGTH = MAX_DATA_LENGTH + 200;
const DAY_MS = 86_400_000;
const UNUSED_LIST_LIFETIME_MS = 365 * DAY_MS;
const EXPIRY_REFRESH_MS = 7 * DAY_MS;

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((entry) => entry.trim());
  const headers = { "Cache-Control": "no-store", "Vary": "Origin", "X-Content-Type-Options": "nosniff" };
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, PUT, DELETE";
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

function reply(status, body, headers) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? headers : { ...headers, "Content-Type": "application/json" },
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readUpdate(request) {
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_LENGTH) return { status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY_LENGTH) return { status: 413 };
  try {
    const { base, data } = JSON.parse(text);
    const valid = Number.isSafeInteger(base) && base >= 0 && typeof data === "string" && ENCRYPTED_DATA.test(data);
    if (!valid) return { status: 400 };
    return data.length > MAX_DATA_LENGTH ? { status: 413 } : { update: { base, data } };
  } catch {
    return { status: 400 };
  }
}

export class SavedList {
  constructor(state) {
    this.storage = state.storage;
  }

  async fetch(request) {
    const { method, tokenHash, update } = await request.json();
    const result = await this.handle(method, tokenHash, update);
    return Response.json(result);
  }

  async handle(method, tokenHash, update) {
    const saved = await this.storage.get("list");
    if (saved && saved.tokenHash !== tokenHash) return { status: 404 };
    if (!saved && !(method === "PUT" && update.base === 0)) return { status: 404 };
    if (method === "GET") return this.read(saved);
    if (method === "DELETE") return this.remove();
    return this.write(saved, tokenHash, update);
  }

  async read(saved) {
    await this.postponeExpiry();
    return { status: 200, body: { version: saved.version, data: saved.data } };
  }

  async write(saved, tokenHash, { base, data }) {
    const version = saved ? saved.version : 0;
    if (base !== version) return { status: 409, body: { version, data: saved.data } };
    await this.storage.put("list", { tokenHash, version: version + 1, data });
    await this.postponeExpiry();
    return { status: 200, body: { version: version + 1 } };
  }

  async remove() {
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
    return { status: 204 };
  }

  async postponeExpiry() {
    const expiry = Date.now() + UNUSED_LIST_LIFETIME_MS;
    const planned = await this.storage.getAlarm();
    if (planned === null || expiry - planned > EXPIRY_REFRESH_MS) await this.storage.setAlarm(expiry);
  }

  async alarm() {
    await this.storage.deleteAll();
  }
}

async function handleList(request, env, listId) {
  const token = TOKEN_HEADER.exec(request.headers.get("Authorization") || "");
  if (!token) return { status: 401 };
  const client = request.headers.get("CF-Connecting-IP") || "unknown";
  const { success } = await env.CLIENT_LIMIT.limit({ key: client });
  if (!success) return { status: 429 };
  let update;
  if (request.method === "PUT") {
    const parsed = await readUpdate(request);
    if (!parsed.update) return parsed;
    update = parsed.update;
  }
  const stub = env.SAVED_LISTS.get(env.SAVED_LISTS.idFromName(listId));
  const response = await stub.fetch("https://saved-list/", {
    method: "POST",
    body: JSON.stringify({ method: request.method, tokenHash: await sha256Hex(token[1]), update }),
  });
  return response.json();
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    const match = LIST_PATH.exec(new URL(request.url).pathname);
    if (!match) return reply(404, { error: 404 }, headers);
    if (request.method === "OPTIONS") return reply(204, null, headers);
    if (!["GET", "PUT", "DELETE"].includes(request.method)) return reply(405, { error: 405 }, headers);
    try {
      const { status, body } = await handleList(request, env, match[1]);
      if (status === 204) return reply(204, null, headers);
      return reply(status, body || { error: status }, headers);
    } catch {
      return reply(503, { error: 503 }, headers);
    }
  },
};
