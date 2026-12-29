const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, cleanCut } = require('../site/worth.js');

const TODAY = '2026-12-29';
const deeds = { n: 100, med: 8000, p25: 7000, p75: 9000 };
const rcnstats = (overrides = {}) => ({ built: TODAY, towns: {
  gliwice: { name: 'Gliwice', flat: { '40-59': { w: { ...deeds, ...overrides.deeds } } }, deeds: { last: '2026-12-01', lag: overrides.lag ?? 28 } },
} });
let serial = 0;
const flat = (overrides = {}) => {
  const listing = { url: `https://example.invalid/${++serial}`, source: 'otodom', type: 'flat', title: `Jasne mieszkanie z balkonem ${serial}`,
    locality: 'Gliwice', ll: [50.3, 18.67], llp: 's', area: 50, rooms: 2, price: 500000, first_seen: '2026-12-01', ...overrides };
  return { price_per_m2: listing.price / listing.area, ...listing };
};
const peers = (count = 12, base = 480000) => Array.from({ length: count }, (_, i) => flat({ price: base + i * 5000 }));
const offer = (overrides) => flat({ price: 380000, title: 'Mieszkanie po remoncie', ...overrides });
const index = (rows, stats = rcnstats()) => create(rows, { districts: { Sośnica: 'Gliwice' }, rcnstats: stats, today: TODAY });
const isWorth = async (candidate, stats) => (await index([candidate, ...peers()], stats).rank()).some(({ lead }) => lead === candidate);

test('the same offer on several portals becomes one group, across a district and its town', () => {
  const first = flat({ source: 'olx' }), second = flat({ source: 'gratka', locality: 'Sośnica', price: 500020, rooms: undefined, image: 'x' });
  const other = flat({ price: 510000 });
  const worth = index([first, second, other]);
  assert.deepEqual(worth.groupOf(first), { ...worth.groupOf(second) });
  assert.equal(worth.groupOf(first).members.length, 2);
  assert.equal(worth.groupOf(first).multiUnit, false);
  assert.deepEqual(worth.collapse([other, first, second]), [other, second]);
  assert.deepEqual(worth.collapse([first, other]), [first, other]);
});

test('rooms, distance, developments and missing facts keep offers apart', () => {
  const alone = (a, b) => assert.equal(index([a, b]).groupOf(a).members.includes(b), false);
  alone(flat({ rooms: 2 }), flat({ rooms: 3 }));
  alone(flat(), flat({ ll: [50.31, 18.67] }));
  alone(flat({ development: true }), flat({ development: true }));
  alone(flat({ locality: undefined }), flat({ locality: undefined }));
  alone(flat({ area: undefined, price_per_m2: 1 }), flat({ area: undefined, price_per_m2: 1 }));
  const townLevel = flat({ ll: [50.4, 18.7], llp: 't' }), street = flat();
  assert.equal(index([townLevel, street]).groupOf(street).members.length, 2);
});

test('three similar ads on one portal are possible separate units', () => {
  const units = [flat(), flat(), flat()];
  assert.equal(index(units).groupOf(units[0]).multiUnit, true);
});

test('archived rows outside the index pass through', () => {
  const archived = flat({ delisted: '2026-12-20' });
  const worth = index(peers());
  assert.deepEqual(worth.collapse([archived]), [archived]);
  assert.equal(worth.compare(archived), null);
  assert.deepEqual(worth.groupOf(archived).members, [archived]);
});

test('a clean cut only falls, ends at the current price and is 2-25%', () => {
  const trail = (...prices) => ({ price: prices.at(-1), price_history: prices.map((price, i) => ({ price, date: `2026-12-0${i + 1}` })) });
  assert.deepEqual(cleanCut(trail(100000, 90000, 90000)), { pct: 100 * (1 - 0.9), abs: 10000, date: '2026-12-02' });
  for (const listing of [trail(100000), trail(100000, 99000), trail(100000, 70000), trail(100000, 110000, 90000),
    { ...trail(100000, 90000), price: 95000 }, { price: 90000 }]) assert.equal(cleanCut(listing), null);
});

test('comparison needs ten close, similar and credible peers', () => {
  const candidate = offer();
  const worth = index([candidate, ...peers()]);
  const { n, median, pct, step, radiusKm } = worth.compare(candidate);
  assert.deepEqual([n, median, Math.round(pct), step, radiusKm], [12, 10150, -25, 0, 1.5]);
  const missing = (candidateRow, others) => assert.equal(index([candidateRow, ...others]).compare(candidateRow), null);
  missing(offer(), peers(9));
  missing(offer({ llp: 't' }), peers());
  missing(offer({ type: 'house' }), peers());
  missing(offer({ title: 'Udział 1/2 w mieszkaniu' }), peers());
  missing(offer(), peers().map((row) => ({ ...row, ll: [50.32, 18.67] })));
  missing(offer(), peers().map((row) => ({ ...row, title: 'Syndyk sprzeda mieszkanie' })));
  missing(offer(), peers().map((row) => ({ ...row, area: 90, price_per_m2: row.price / 90 })));
});

test('the most expensive offer is on the last step', () => {
  const expensive = offer({ price: 700000 });
  assert.equal(index([expensive, ...peers()]).compare(expensive).step, 4);
});

test('worth checking requires every condition', async () => {
  assert.equal(await isWorth(offer()), true);
  for (const overrides of [
    { price: 480000 }, { price: 300000 }, { first_seen: '2026-05-01' }, { first_seen: undefined },
    { title: 'Mieszkanie do remontu' }, { title: 'Mieszkanie na sprzedaż, 50 m²' }, { title: 'Rezerwacja' },
    { price_per_m2: 9000 }, { development: true },
  ]) assert.equal(await isWorth(offer(overrides)), false, JSON.stringify(overrides));
  assert.equal(await isWorth(offer(), rcnstats({ deeds: { n: 29 } })), false);
  assert.equal(await isWorth(offer(), rcnstats({ deeds: { med: 7500 } })), false);
  assert.equal(await isWorth(offer(), rcnstats({ lag: 181 })), false);
  assert.equal(await isWorth(offer(), null), false);
});

test('ranking orders by advantage, then clean cut, and has no warnings', async () => {
  const modest = offer({ price: 400000 });
  const strong = offer({ price: 370000 });
  const cut = offer({ price: 371000, price_history: [{ price: 390000, date: '2026-12-01' }, { price: 371000, date: '2026-12-10' }] });
  const worth = index([modest, strong, cut, ...peers(20)]);
  const ranking = await worth.rank();
  assert.deepEqual(ranking.map(({ lead }) => lead), [cut, strong, modest]);
  assert.ok(ranking.every(({ lead }) => worth.warnings(lead).length === 0));
  assert.equal(worth.rank(), worth.rank());
});

test('warnings name the risk without hiding ordinary sales text', () => {
  const warningsFor = (overrides) => { const row = flat(overrides); return index([row]).warnings(row); };
  const expected = [
    ['Udział 1/6 w mieszkaniu', 'Możliwa sprzedaż udziału'],
    ['Syndyk sprzeda mieszkanie', 'Możliwa licytacja lub przetarg'],
    ['Sprzedaż przez komornika', 'Możliwa licytacja lub przetarg'],
    ['Mieszkanie z lokatorem', 'Lokal może być zajęty'],
    ['Służebność osobista', 'Lokal może być zajęty'],
    ['Odstąpię partycypację TBS', 'Sprawdź formę własności'],
    ['ZAREZERWOWANE dwa pokoje', 'Może być nieaktualne'],
  ];
  for (const [title, warning] of expected) assert.deepEqual(warningsFor({ title }), [warning]);
  for (const title of ['Idealne pod wynajem', 'Garaż i komórka lokatorska', 'Kawalerka, piętro 1/4', 'Mieszkanie 1/2 pokoje'])
    assert.deepEqual(warningsFor({ title }), [], title);
  assert.deepEqual(warningsFor({ price: 9000 }), ['Cena wygląda na błędną']);
  assert.deepEqual(warningsFor({ price_per_m2: 5000 }), ['Cena i metraż się nie zgadzają']);
  assert.deepEqual(warningsFor({ price: 200000 }), ['Podejrzanie tanio: sprawdź stan prawny i metraż']);
});
