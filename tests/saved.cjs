const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const memory = new Map();
let writesFail = false;
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => { if (writesFail) throw Error('QuotaExceededError'); memory.set(key, String(value)); },
  removeItem: (key) => memory.delete(key),
};
const lookup = require('../site/lookup.js');
const saved = require('../site/saved.js');

const BASE = 'https://example.invalid/rentgen/';
const URL_A = 'https://www.otodom.pl/pl/oferta/mieszkanie-ID4Ehz0';
const URL_B = 'https://gratka.pl/nieruchomosci/mieszkanie/ob/49832723';
const KEY_A = 'otodom:4Ehz0';
const LISTING = { url: URL_A, type: 'flat', title: 'Dwa pokoje', locality: 'Opole', area: 50, rooms: 2, price: 400000, image: 'https://img.example/x.jpg' };
const plain = (text) => text.replace(/\s/g, ' ');

function index(entries, { regions = [{ slug: 'opolskie' }], requests = [] } = {}) {
  return async (url) => {
    requests.push(url);
    const { pathname } = new URL(url);
    if (pathname.endsWith('/manifest.json')) return { ok: true, status: 200, json: async () => ({ schema: 1, v: 'x', shards: 4, regions }) };
    const shard = Number(pathname.match(/(\d+)\.json$/)[1]);
    const table = Object.fromEntries(Object.entries(entries).filter(([key]) => lookup.shardOf(key, 4) === shard));
    return { ok: true, status: 200, json: async () => table };
  };
}

const card = (summary = {}, reference = { c: URL_A }) => ({ r: 'opolskie', ...reference, s: { ty: 'flat', ar: 50, p: 400000, ...summary } });
const refresh = (entries, options) => saved.refresh({ base: BASE, fetcher: index(entries, options) });
const textsOf = (result) => result.changes.map((change) => plain(change.text));

function editSeen(seen) {
  const store = JSON.parse(memory.get('rentgen.saved.v1'));
  store.items[0].seen = seen;
  memory.set('rentgen.saved.v1', JSON.stringify(store));
}

beforeEach(() => { memory.clear(); writesFail = false; });

test('toggle saves one record per portal ad and removes it again', () => {
  assert.equal(saved.toggle(LISTING, 'opolskie'), true);
  assert.equal(saved.has(`${URL_A}?utm=1`), true);
  const [item] = saved.list();
  assert.deepEqual([item.id, item.town, item.status, item.note, item.seen], [KEY_A, 'Opole', 'todo', '', null]);
  assert.equal(saved.toggle(LISTING, 'opolskie'), false);
  assert.deepEqual(saved.list(), []);
});

test('unknown listing fields and unsafe addresses are not stored', () => {
  saved.toggle({ ...LISTING, kw_number: 'GL1G/00000002/0', image: 'javascript:alert(1)' }, 'opolskie');
  assert.equal(saved.list()[0].image, null);
  assert.doesNotMatch(memory.get('rentgen.saved.v1') + saved.exportText(), /GL1G|kw_number|javascript/);
  assert.equal(saved.toggle({ url: 'javascript:alert(1)' }, 'opolskie'), false);
});

test('note and status survive, invalid status falls back', () => {
  saved.toggle(LISTING, 'opolskie');
  assert.equal(saved.update(KEY_A, { note: 'Zadzwonić', status: 'viewed' }), true);
  assert.deepEqual([saved.list()[0].note, saved.list()[0].status], ['Zadzwonić', 'viewed']);
  saved.update(KEY_A, { status: 'sprzedane' });
  assert.equal(saved.list()[0].status, 'todo');
});

test('price change stays until acknowledged and then clears', async () => {
  saved.toggle(LISTING, 'opolskie');
  const entries = { [KEY_A]: [card({ p: 385000 })] };
  assert.deepEqual(textsOf((await refresh(entries))[0]), ['Cena spadła o 15 000 zł']);
  assert.equal((await refresh(entries))[0].changes[0].kind, 'price-down');
  assert.equal(saved.acknowledge(KEY_A), true);
  assert.deepEqual((await refresh(entries))[0].changes, []);
  assert.equal(saved.list()[0].price, 400000);
  assert.deepEqual(textsOf((await refresh({ [KEY_A]: [card({ p: 390000 })] }))[0]), ['Cena wzrosła o 5000 zł']);
});

test('delisting, deed match and return are told apart', async () => {
  saved.toggle(LISTING, 'opolskie');
  const archived = (summary) => ({ [KEY_A]: [card(summary, { a: 'key' })] });
  assert.deepEqual(textsOf((await refresh(archived()))[0]), ['Zniknęło z portali']);
  assert.deepEqual(textsOf((await refresh(archived({ sd: true })))[0]), ['Sprzedane według aktu notarialnego']);
  saved.acknowledge(null);
  assert.deepEqual((await refresh(archived({ sd: true })))[0].changes, []);
  assert.deepEqual(textsOf((await refresh({ [KEY_A]: [card()] }))[0]), ['Wystawione ponownie']);
  editSeen({ p: 400000, gone: false, sold: false, rl: 1 });
  assert.deepEqual(textsOf((await refresh({ [KEY_A]: [card({ rl: 2 })] }))[0]), ['Wystawione ponownie']);
  editSeen(null);
  assert.deepEqual((await refresh({ [KEY_A]: [card({ rl: 2 })] }))[0].changes, []);
});

test('missing price never becomes a price change', async () => {
  saved.toggle(LISTING, 'opolskie');
  assert.deepEqual((await refresh({ [KEY_A]: [card({ p: undefined })] }))[0].changes, []);
  saved.acknowledge(null);
  assert.equal(saved.list()[0].seen.p, 400000);
  saved.remove(KEY_A);
  saved.toggle({ ...LISTING, price: null }, 'opolskie');
  assert.deepEqual((await refresh({ [KEY_A]: [card()] }))[0].changes, []);
});

test('a missing ad is reported once and an unavailable region is not a missing ad', async () => {
  saved.toggle(LISTING, 'opolskie');
  assert.deepEqual(textsOf((await refresh({}))[0]), ['Nie widzimy tej oferty w najnowszych danych']);
  const unavailable = (await refresh({}, { regions: [{ slug: 'slaskie' }] }))[0];
  assert.deepEqual([unavailable.state, unavailable.changes], ['unavailable', []]);
  await refresh({});
  saved.acknowledge(null);
  const acknowledged = (await refresh({}))[0];
  assert.deepEqual([acknowledged.state, acknowledged.changes], ['missing', []]);
  assert.deepEqual(textsOf((await refresh({ [KEY_A]: [card()] }))[0]), ['Znów widzimy tę ofertę w danych']);
  saved.acknowledge(null);
  assert.deepEqual((await refresh({ [KEY_A]: [card()] }))[0].changes, []);
  assert.equal((await refresh({}, { regions: [] }))[0].state, 'unavailable');
});

test('exact card wins, then a similar current card, then the archive', async () => {
  saved.toggle(LISTING, 'opolskie');
  const other = { c: URL_B };
  const pick = async (...matches) => (await refresh({ [KEY_A]: matches }))[0].current;
  assert.equal((await pick(card({ p: 1 }, other), card({ p: 2 }))).p, 2);
  assert.equal((await pick(card({ p: 1, ar: 90 }, other), card({ p: 2, ar: 50.6 }, other))).p, 2);
  assert.equal((await pick(card({ p: 1, ty: 'house' }, other), card({ p: 3 }, { a: 'key' }))).p, 3);
  assert.equal(await pick(card({ ar: 90 }, other)), null);
});

test('one refresh fetches the manifest and each shard once', async () => {
  saved.toggle(LISTING, 'opolskie');
  saved.toggle({ ...LISTING, url: URL_B }, 'opolskie');
  saved.toggle({ ...LISTING, url: 'https://example.com/oferta' }, 'opolskie');
  const requests = [];
  const results = await refresh({ [KEY_A]: [card({ p: 1 })] }, { requests });
  assert.equal(new Set(requests).size, requests.length);
  assert.equal(results[0].item.id, KEY_A);
  const untracked = results.find((result) => result.item.id.startsWith('url:'));
  assert.deepEqual([untracked.notice, untracked.changes], ['Tego linku nie umiemy śledzić', []]);
});

test('a broken index rejects and does not touch saved state', async () => {
  saved.toggle(LISTING, 'opolskie');
  const before = memory.get('rentgen.saved.v1');
  await assert.rejects(saved.refresh({ base: BASE, fetcher: async () => ({ ok: false, status: 503 }) }));
  assert.equal(memory.get('rentgen.saved.v1'), before);
});

test('full or blocked storage returns false without throwing', () => {
  saved.toggle(LISTING, 'opolskie');
  writesFail = true;
  assert.equal(saved.toggle({ ...LISTING, url: URL_B }, 'opolskie'), false);
  assert.equal(saved.has(URL_B), false);
  assert.equal(saved.update(KEY_A, { note: 'x' }), false);
  assert.equal(saved.remove(KEY_A), false);
  assert.equal(saved.acknowledge(null), false);
  assert.equal(saved.saveSearch({ region: 'opolskie', snapshot: {}, label: 'x', keys: [1] }), false);
  assert.equal(saved.importText(JSON.stringify({ saved: [{ ...LISTING, url: URL_B }] })), false);
  assert.equal(saved.isWritable(), false);
});

test('a copy that fits only in part changes nothing', () => {
  saved.toggle(LISTING, 'opolskie');
  const before = memory.get('rentgen.saved.v1');
  const { setItem } = globalThis.localStorage;
  globalThis.localStorage.setItem = (key, value) => { if (key.includes('searches')) throw Error('full'); setItem(key, value); };
  const text = JSON.stringify({ saved: [{ ...LISTING, url: URL_B }], searches: [{ region: 'opolskie', snapshot: {}, keys: [1] }] });
  const outcome = saved.importText(text);
  globalThis.localStorage.setItem = setItem;
  assert.equal(outcome, false);
  assert.equal(memory.get('rentgen.saved.v1'), before);
});

test('corrupt stores read as empty and broken entries are dropped', () => {
  for (const text of ['{oops', '7', '{"items":5}', '{"v":1,"items":[null,7,{"url":5},{"url":"javascript:x"}]}']) {
    memory.set('rentgen.saved.v1', text);
    memory.set('rentgen.searches.v1', text);
    assert.deepEqual([saved.list(), saved.searches()], [[], []], text);
  }
});

test('searches match by meaning, report unseen keys and remember seen ones', () => {
  const search = saved.saveSearch({ region: 'opolskie', label: 'Opole', keys: [1, 2], snapshot: { type: 'flat', source: 'all', localities: ['Opole', 'Brzeg'], maxPrice: '500000', sort: 'newest' } });
  const same = { maxPrice: 500000, localities: ['Brzeg', 'Opole'], type: 'flat', q: '' };
  assert.equal(saved.searchFor('opolskie', same).id, search.id);
  assert.equal(saved.searchFor('slaskie', same), null);
  assert.equal(saved.searchFor('opolskie', { ...same, minRooms: '2' }), null);
  assert.deepEqual(saved.newKeys(saved.searchFor('opolskie', same), [2, 3]), [3]);
  assert.equal(saved.acknowledgeSearch(search.id, [2, 3]), true);
  assert.deepEqual(saved.newKeys(saved.searchFor('opolskie', same), [1, 2, 3, 4]), [4]);
  assert.equal(saved.removeSearch(search.id), true);
  assert.deepEqual(saved.searches(), []);
});

test('a search above 3000 keys is refused', () => {
  const keys = Array.from({ length: 3001 }, (_, i) => i);
  assert.equal(saved.saveSearch({ region: 'opolskie', snapshot: {}, label: 'x', keys }), false);
  assert.equal(saved.saveSearch({ region: 'opolskie', snapshot: {}, label: 'x', keys: keys.slice(1) }).keys.length, 3000);
});

test('a copy restores offers and searches without overwriting notes', () => {
  saved.toggle(LISTING, 'opolskie');
  saved.update(KEY_A, { note: 'stara' });
  saved.saveSearch({ region: 'opolskie', snapshot: { type: 'flat' }, label: 'Mieszkania', keys: [1] });
  const text = saved.exportText();
  memory.clear();
  assert.deepEqual(saved.importText(text), { added: 2, rejected: 0 });
  saved.update(KEY_A, { note: 'nowa' });
  assert.deepEqual(saved.importText(text), { added: 0, rejected: 0 });
  assert.equal(saved.list()[0].note, 'nowa');
  assert.deepEqual(saved.importText('nie json'), { added: 0, rejected: 1 });
  assert.deepEqual(saved.importText(JSON.stringify({ saved: [{ url: 'javascript:alert(1)' }, { url: URL_B }] })), { added: 1, rejected: 1 });
});

test('listeners hear every write', () => {
  let heard = 0;
  const stop = saved.onChange(() => { heard += 1; });
  saved.toggle(LISTING, 'opolskie');
  saved.remove(KEY_A);
  stop();
  saved.toggle(LISTING, 'opolskie');
  assert.equal(heard, 2);
});

test('a synchronized document replaces the list and an unreadable list is not reported as empty', () => {
  assert.deepEqual(saved.readDocument(), { v: 1, items: null, searches: null });
  saved.toggle(LISTING, 'opolskie');
  const { items } = saved.readDocument();
  assert.equal(saved.replaceDocument({ v: 1, items: [{ ...items[0], note: 'z telefonu' }, { url: 'javascript:alert(1)' }], searches: [] }), true);
  assert.deepEqual(saved.list().map((item) => item.note), ['z telefonu']);
  assert.deepEqual(saved.readDocument().searches, []);
  memory.set('rentgen.saved.v1', '{broken');
  assert.equal(saved.readDocument().items, null);
});
