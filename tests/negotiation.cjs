const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assess, asText, pastSales } = require('../site/negotiation.js');
const NOW = Date.parse('2026-12-14T12:00:00Z');
const gap = { n: 40, med_pct: -4, med_days: 50, where: 'Opole' };
const peers = (pct, median = 6000) => ({ n: 30, median, pct, radiusKm: 1.5 });
const base = { url: 'https://example.invalid/a', type: 'flat', area: 50, price: 400000, price_per_m2: 8000 };

test('a long, cut, relisted, overpriced listing on two portals is a strong buyer position', () => {
  const listing = { ...base, first_seen: '2026-05-01', relisted: true, prev_price: 430000,
    offers: [{ source: 'otodom', price: 400000 }, { source: 'gratka', price: 385000 }] };
  const result = assess(listing, { peers: peers(33), gap, discount: { pct: 7, abs: 30000 }, now: NOW });
  assert.equal(result.verdict.level, 'strong');
  assert.match(result.buyer[0], /Gratka kosztuje 385 000 zł/);
  assert.ok(result.buyer.some((t) => /na rynku od 227 dni.*ok\. 50 dniach/.test(t)));
  assert.ok(result.buyer.some((t) => /zniknęło i wróciło.*430 000 zł/.test(t)));
  assert.ok(result.buyer.some((t) => /o 33% wyższa niż w podobnych ogłoszeniach.*30 podobnych ogłoszeń w promieniu 1,5 km/.test(t)));
  assert.deepEqual(result.seller, []);
  assert.deepEqual([result.range.low, result.range.high], [340000, 384000]);
  assert.equal(result.range.capped, true);
});

test('a fresh listing priced below nearby ads gives the seller the stronger hand', () => {
  const result = assess({ ...base, price: 270000, price_per_m2: 5400, first_seen: '2026-12-10' }, { peers: peers(-10), gap, now: NOW });
  assert.equal(result.verdict.level, 'weak');
  assert.ok(result.seller.some((t) => /o 10% niższa niż w podobnych ogłoszeniach/.test(t)));
  assert.ok(result.seller.some((t) => /świeża \(4 dni\)/.test(t)));
  assert.deepEqual([result.range.low, result.range.high], [259000, 259000]);
});

test('no buyer argument says so instead of inventing one', () => {
  const result = assess({ ...base, first_seen: '2026-11-20' }, { now: NOW });
  assert.deepEqual(result.buyer, []);
  assert.match(result.verdict.text, /Negocjuj raczej warunki/);
  assert.equal(result.range, null);
});

test('small samples are ignored', () => {
  const result = assess({ ...base, first_seen: '2026-11-20' }, { peers: { ...peers(40), n: 4 }, gap: { ...gap, n: 3 }, now: NOW });
  assert.deepEqual(result.buyer, []);
  assert.equal(result.range, null);
});

test('primary market gets the developer advice and no history arguments or range', () => {
  const result = assess({ ...base, development: true, first_seen: '2026-01-01', relisted: true }, { peers: peers(12), gap, discount: { pct: 5, abs: 1 }, now: NOW });
  assert.match(result.seller[0], /Rynek pierwotny/);
  assert.match(result.verdict.text, /^Umiarkowana|^Słaba/);
  assert.equal(result.buyer.length, 1);
  assert.equal(result.range, null);
});

test('a big rise since the previous notarial sale is a question for the seller', () => {
  const listing = { ...base, first_seen: '2026-11-20', sales: [{ kind: 'past', date: '2021-03-01', price: 250000, confidence: 'wysoka' }] };
  const result = assess(listing, { now: NOW });
  assert.match(result.buyer[0], /2021-03-01 za 250 000 zł.*o 60% wyższa/);
});

test('copied text carries verdict, arguments, range and the ad link', () => {
  const listing = { ...base, first_seen: '2026-05-01' };
  const text = asText(assess(listing, { peers: peers(33), gap, now: NOW }), listing);
  assert.match(text, /^Mocna|^Umiarkowana/);
  assert.match(text, /\n- /);
  assert.match(text, /Orientacyjna pierwsza propozycja/);
  assert.ok(text.endsWith(listing.url));
});

test('implausible price cuts become a warning, not an argument', () => {
  const result = assess({ ...base, price: 228000, first_seen: '2026-11-20', price_history: [{ date: '2026-11-20', price: 400000 }, { date: '2026-12-01', price: 228000 }] }, { now: NOW });
  assert.deepEqual(result.buyer, []);
  assert.match(result.notes[0], /różnią się o 43%.*raczej błąd/);
});

test('a development without buyer arguments gets developer advice as the verdict', () => {
  const result = assess({ ...base, development: true, price_per_m2: 6000 }, { peers: peers(0), now: NOW });
  assert.match(result.verdict.text, /^Rynek pierwotny/);
});

test('the first offer uses the typical gap and nearby asks, never deeper than 15%', () => {
  const near = assess({ ...base, first_seen: '2026-11-20' }, { peers: peers(6, 7500), gap, now: NOW });
  assert.deepEqual([near.range.low, near.range.high], [375000, 384000]);
  assert.match(near.range.why.join(' '), /mediana podobnych ogłoszeń × powierzchnia/);
  const cheap = assess({ ...base, first_seen: '2026-11-20' }, { peers: peers(-20, 10000), now: NOW });
  assert.equal(cheap.range, null);
  assert.match(cheap.verdict.text, /Negocjuj raczej/);
});

test('deed medians no longer count as an argument', () => {
  const result = assess({ ...base, first_seen: '2026-11-20' }, { bench: { n: 500, med: 6000, gapPct: 33 }, now: NOW });
  assert.deepEqual([result.buyer, result.seller, result.range], [[], [], null]);
});

test('contradicting deeds are never presented as the past sale of this property', () => {
  const sale = (date, price, addr) => ({ kind: 'past', date, price, addr, confidence: 'średnia' });
  assert.equal(pastSales({ sales: [sale('2021-03-01', 250000), sale('2021-06-01', 120000)] }).certain, false);
  assert.equal(pastSales({ sales: [sale('2021-03-01', 250000), sale('2021-06-01', 250000)] }).certain, true);
  assert.equal(pastSales({ sales: [sale('2018-03-01', 200000), sale('2021-06-01', 250000)] }).certain, true);
  assert.equal(pastSales({ sales: [sale('2018-03-01', 200000, 'Polna 1'), sale('2021-06-01', 250000, 'Leśna 2')] }).certain, false);
  const mixed = pastSales({ sales: [sale('2018-01-01', 200000), sale('2018-02-01', 300000), sale('2023-06-01', 400000)] });
  assert.deepEqual(mixed.sales.map(mixed.isCertain), [false, false, true]);
  assert.equal(pastSales({}).latest, null);
  const listing = { ...base, first_seen: '2026-11-20', sales: [sale('2021-03-01', 250000), sale('2021-06-01', 120000)] };
  assert.deepEqual(assess(listing, { now: NOW }).buyer, []);
});

test('without comparable ads the verdict never calls the price normal', () => {
  const alone = assess({ ...base, first_seen: '2026-11-20' }, { gap, now: NOW });
  assert.match(alone.verdict.text, /mamy mało argumentów/);
  const near = assess({ ...base, first_seen: '2026-11-20' }, { peers: peers(0), gap, now: NOW });
  assert.match(near.verdict.text, /cena wygląda rynkowo/);
});

test('fresh offers use correct Polish day forms', () => {
  const freshText = (first_seen) => assess({ ...base, first_seen }, { now: NOW }).seller[0];
  assert.match(freshText('2026-12-14'), /dodana dziś/);
  assert.match(freshText('2026-12-13'), /\(1 dzień\)/);
  assert.match(freshText('2026-12-12'), /\(2 dni\)/);
});
