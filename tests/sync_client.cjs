const { test } = require("node:test");
const assert = require("node:assert/strict");
const Sync = require("../site/sync.js");

const document = (items = [], searches = []) => ({ v: 1, items, searches });
const offer = (id, extra = {}) => ({ id, price: 100, note: "", status: "new", ...extra });

function memoryStorage() {
  const entries = new Map();
  return {
    getItem: (key) => (entries.has(key) ? entries.get(key) : null),
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
}

async function workerFetch() {
  const { default: worker, SavedList } = await import("../sync/worker.mjs");
  const objects = new Map();
  const storage = () => {
    const values = new Map();
    let alarm = null;
    return {
      get: async (key) => values.get(key), put: async (key, value) => values.set(key, structuredClone(value)),
      deleteAll: async () => values.clear(), getAlarm: async () => alarm,
      setAlarm: async (time) => { alarm = time; }, deleteAlarm: async () => { alarm = null; },
    };
  };
  const env = {
    ALLOWED_ORIGINS: "https://site.test",
    limited: false,
    CLIENT_LIMIT: { limit: async () => ({ success: !env.limited }) },
    SAVED_LISTS: {
      idFromName: (name) => name,
      get: (id) => {
        if (!objects.has(id)) objects.set(id, new SavedList({ storage: storage() }));
        return { fetch: (url, options) => objects.get(id).fetch(new Request(url, options)) };
      },
    },
  };
  const requests = [];
  const send = async (url, options = {}) => {
    const { cache, referrerPolicy, ...init } = options;
    requests.push({ url, ...init });
    return worker.fetch(new Request(url, init), env);
  };
  return { send, env, objects, requests };
}

function device(send, initial = document()) {
  const box = { saved: initial, statuses: [], writable: true };
  box.client = Sync.createClient({
    endpoint: "https://sync.test", storage: memoryStorage(), fetch: (...args) => box.fetch(...args),
    readDocument: () => structuredClone(box.saved),
    writeDocument: (next) => { if (box.writable) box.saved = structuredClone(next); return box.writable; },
    onStatus: (status) => box.statuses.push(status),
  });
  box.fetch = send;
  return box;
}

async function connectedPair(items) {
  const server = await workerFetch();
  const phone = device(server.send, document(items));
  const laptop = device(server.send);
  await laptop.client.join(await phone.client.create());
  return { server, phone, laptop };
}

test("a second device receives the list and both exchange edits", async () => {
  const { phone, laptop } = await connectedPair([offer("a"), offer("b")]);
  assert.deepEqual(laptop.saved.items.map((item) => item.id), ["a", "b"]);
  phone.saved.items[0].note = "zadzwonić";
  laptop.saved.items[0].status = "seen";
  await phone.client.sync();
  await laptop.client.sync();
  await phone.client.sync();
  for (const box of [phone, laptop]) {
    assert.equal(box.saved.items.find((item) => item.id === "a").note, "zadzwonić");
    assert.equal(box.saved.items.find((item) => item.id === "a").status, "seen");
  }
});

test("a removal reaches the other device and does not come back", async () => {
  const { phone, laptop } = await connectedPair([offer("a"), offer("b")]);
  phone.saved.items = phone.saved.items.filter((item) => item.id !== "a");
  await phone.client.sync();
  await laptop.client.sync();
  await phone.client.sync();
  assert.deepEqual(phone.saved.items.map((item) => item.id), ["b"]);
  assert.deepEqual(laptop.saved.items.map((item) => item.id), ["b"]);
});

test("an edit wins over a removal made elsewhere", () => {
  const base = document([offer("a")]);
  const merged = Sync.mergeDocuments(base, document([offer("a", { note: "ważne" })]), document());
  assert.equal(merged.items[0].note, "ważne");
});

test("joining keeps offers that were already saved on the joining device", async () => {
  const server = await workerFetch();
  const phone = device(server.send, document([offer("a")]));
  const laptop = device(server.send, document([offer("z")]));
  await laptop.client.join(await phone.client.create());
  await phone.client.sync();
  assert.deepEqual(phone.saved.items.map((item) => item.id).sort(), ["a", "z"]);
});

test("a conflicting write retries without reviving an offer removed in between", async () => {
  const { server, phone, laptop } = await connectedPair([offer("a")]);
  laptop.saved.items.push(offer("x"));
  await laptop.client.sync();
  phone.saved.items.push(offer("p"));
  let interrupted = false;
  phone.fetch = async (url, options) => {
    if (options.method === "PUT" && !interrupted) {
      interrupted = true;
      laptop.saved.items = laptop.saved.items.filter((item) => item.id !== "x");
      await laptop.client.sync();
    }
    return server.send(url, options);
  };
  assert.equal(await phone.client.sync(), true);
  assert.deepEqual(phone.saved.items.map((item) => item.id).sort(), ["a", "p"]);
});

test("seen search keys from both devices are combined", () => {
  const search = (keys) => ({ id: "s", label: "Katowice", keys });
  const merged = Sync.mergeDocuments(document([], [search([1])]), document([], [search([1, 2])]), document([], [search([1, 3])]));
  assert.deepEqual([...merged.searches[0].keys].sort(), [1, 2, 3]);
});

test("the server sees neither the secret nor readable content", async () => {
  const server = await workerFetch();
  const phone = device(server.send, document([offer("otodom:4Ehz0", { note: "tajna notatka" })]));
  const secret = await phone.client.create();
  const traffic = JSON.stringify(server.requests);
  for (const hidden of [secret, "tajna", "otodom"]) assert.equal(traffic.includes(hidden), false);
  assert.equal(server.requests[0].url.includes(server.requests[0].headers.Authorization.slice(7)), false);
});

test("a wrong token, an unknown list and a deleted list look the same", async () => {
  const { server, phone, laptop } = await connectedPair([offer("a")]);
  const { url } = server.requests[0];
  const wrong = { headers: { Authorization: `Bearer ${"0".repeat(64)}` } };
  assert.equal((await server.send(url, wrong)).status, 404);
  assert.equal((await server.send(url.replace(/[0-9a-f]{64}/, "0".repeat(64)), wrong)).status, 404);
  assert.equal(await phone.client.removeEverywhere(), true);
  assert.equal(phone.client.state(), null);
  assert.equal(await laptop.client.sync(), false);
  assert.equal(laptop.statuses.at(-1).code, "missing");
  assert.equal(laptop.saved.items.length, 1);
});

test("failures are reported and never empty the local list", async () => {
  const { server, phone } = await connectedPair([offer("a")]);
  phone.fetch = async () => { throw new TypeError("network"); };
  assert.equal(await phone.client.sync(), false);
  assert.equal(phone.statuses.at(-1).code, "offline");
  phone.fetch = server.send;
  server.env.limited = true;
  await phone.client.sync();
  assert.equal(phone.statuses.at(-1).code, "busy");
  server.env.limited = false;
  phone.fetch = async (url, options) => (options.method === "GET"
    ? Response.json({ version: 1, data: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }) : server.send(url, options));
  await phone.client.sync();
  assert.equal(phone.statuses.at(-1).code, "damaged");
  assert.equal(phone.saved.items.length, 1);
});

test("a full browser storage does not turn into a removal", async () => {
  const { phone, laptop } = await connectedPair([offer("a")]);
  phone.saved.items.push(offer("b"));
  await phone.client.sync();
  laptop.writable = false;
  assert.equal(await laptop.client.sync(), false);
  assert.equal(laptop.statuses.at(-1).code, "storage");
  laptop.writable = true;
  await laptop.client.sync();
  assert.equal(laptop.saved.items.length, 2);
});

test("the worker validates requests and limits browser origins", async () => {
  const { send } = await workerFetch();
  const url = `https://sync.test/v1/lists/${"a".repeat(64)}`;
  const headers = { Authorization: `Bearer ${"b".repeat(64)}`, Origin: "https://site.test" };
  const put = (body) => send(url, { method: "PUT", headers, body });
  assert.equal((await send(url)).status, 401);
  assert.equal((await send("https://sync.test/")).status, 404);
  assert.equal((await send(url, { method: "POST", headers, body: "{}" })).status, 405);
  for (const body of ["{", "null", '{"base":-1,"data":"a"}', '{"base":0,"data":"<b>"}', '{"base":0}'])
    assert.equal((await put(body)).status, 400);
  assert.equal((await put(JSON.stringify({ base: 0, data: "a".repeat(1_500_001) }))).status, 413);
  assert.equal((await put('{"base":3,"data":"a"}')).status, 404);
  const created = await put('{"base":0,"data":"a"}');
  assert.equal(created.headers.get("Access-Control-Allow-Origin"), "https://site.test");
  assert.equal((await put('{"base":0,"data":"b"}')).status, 409);
  const foreign = await send(url, { headers: { ...headers, Origin: "https://evil.test" } });
  assert.equal(foreign.headers.get("Access-Control-Allow-Origin"), null);
});

test("only a complete secret is accepted from a link", () => {
  const secret = Sync.newSecret();
  assert.equal(Sync.secretFromHash(`#sync=${secret}`), secret);
  for (const hash of ["", "#sync=", "#sync=short", `#sync=${secret}x`, null]) assert.equal(Sync.secretFromHash(hash), null);
});

test("a lost or damaged local list is restored and never sent as a removal", async () => {
  const { phone, laptop } = await connectedPair([offer("a"), offer("b")]);
  laptop.saved = { v: 1, items: null, searches: [] };
  assert.equal(await laptop.client.sync(), true);
  assert.deepEqual(laptop.saved.items.map((item) => item.id), ["a", "b"]);
  await phone.client.sync();
  assert.equal(phone.saved.items.length, 2);
});
