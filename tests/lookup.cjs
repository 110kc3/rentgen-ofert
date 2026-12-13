const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const lookup = require('../site/lookup.js');
const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/lookup_keys.json'), 'utf8'));
const SITE = process.env.LOOKUP_SITE;
const BASE = 'https://example.invalid/rentgen/';

function fileFetcher(requests) {
  return async (url) => {
    requests.push(url);
    const relative = new URL(url).pathname.slice(new URL(BASE).pathname.length);
    const file = path.join(SITE, relative);
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) };
  };
}

test('portal keys match the shared vectors', () => {
  for (const [url, expected] of vectors.cases) assert.equal(lookup.portalKey(url), expected, url);
});

test('shared text yields its first link without trailing punctuation', () => {
  assert.equal(lookup.extractUrl('Zobacz: https://www.otodom.pl/pl/oferta/x-ID4Ehz0.'), 'https://www.otodom.pl/pl/oferta/x-ID4Ehz0');
  assert.equal(lookup.extractUrl('bez linku'), null);
});

test('found links resolve to region deep links with a summary', async () => {
  const requests = [];
  const result = await lookup.find('Polecam https://gratka.pl/nieruchomosci/mieszkanie-opole/ob/49832723?x=1',
    { base: BASE, fetcher: fileFetcher(requests) });
  assert.equal(result.status, 'found');
  assert.equal(result.key, 'gratka:49832723');
  assert.equal(requests.length, 2);
  const [entry] = result.matches;
  const href = new URL(entry.href);
  assert.equal(href.pathname, '/rentgen/region/opolskie/');
  assert.equal(href.searchParams.get('o'), 'https://www.otodom.pl/pl/oferta/mieszkanie-ID4Ehz0');
  assert.deepEqual(lookup.priceChange(entry.s), { abs: -20000, pct: -5 });
});

test('archived histories open by detail key', async () => {
  const result = await lookup.find('https://opole.nieruchomosci-online.pl/dom,stary/26939691.html',
    { base: BASE, fetcher: fileFetcher([]) });
  assert.equal(result.status, 'found');
  assert.ok(new URL(result.matches[0].href).searchParams.get('a'));
});

test('unknown, unsupported and non-ad links are told apart without fetching the index', async () => {
  const requests = [];
  const fetcher = fileFetcher(requests);
  assert.equal((await lookup.find('https://www.otodom.pl/pl/oferta/inne-ID9zzzz', { base: BASE, fetcher })).status, 'missing');
  const before = requests.length;
  assert.equal((await lookup.find('https://example.com/x', { base: BASE, fetcher })).status, 'unsupported');
  const listing = await lookup.find('https://www.olx.pl/nieruchomosci/', { base: BASE, fetcher });
  assert.equal(listing.status, 'not-an-ad');
  assert.equal(listing.portal.id, 'olx');
  assert.equal(requests.length, before);
});

test('a broken index is an error, not a miss', async () => {
  const fetcher = async () => ({ ok: false, status: 503, json: async () => null });
  await assert.rejects(lookup.find('https://www.otodom.pl/pl/oferta/x-ID4Ehz0', { base: BASE, fetcher }));
});
