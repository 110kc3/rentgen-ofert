(function (root) {
  "use strict";
  const RADIUS_KM = 1.5;
  const SAME_PLACE_KM = 0.6;
  const MIN_PEERS = 10;
  const MIN_DEEDS = 30;
  const MAX_REGISTER_LAG_DAYS = 180;
  const MAX_AGE_DAYS = 180;
  const SUSPICIOUS_PCT = 35;
  const PRICE_AREA_TOLERANCE = 0.05;
  const RANK_CHUNK = 300;
  const DAY_MS = 864e5;
  const AREA_KEY_SPAN = 1e6;
  const CELLS_PER_LAT = 50;
  const CELLS_PER_LON = 35;

  const JUNK = /rezerwac|sprzedane|lokal przy|udzial|\b1\/[2-9]\b|syndyk|licytac|przetarg|upadlos|komornic|wywolawcz|\btbs\b|partycypac|z lokator|lokatorem|dozywo|sluzebn|zasiedl|najem|wynajm|odstapi|cesj|letnisk|holender|mobiln|kontener|domek|rekreac|pakiet|lokali\b|zamian|zamien|inwestor|bez ksiegi|bez kw|strych|do adaptacj|biur|uslug|lokal uzytk|aparthotel|condo|piwnic[ay] mieszk/;
  const NEEDS_WORK = /do (kapitalnego |generalnego |wlasnego |czesciowego |lekkiego )?(remontu|odnow|odswiez|wykoncz|aranz|modern)|wlasnej aranz|remont kapit|rozbior|ruin|stan (surowy|dewel)|dewelopersk|potencjal/;
  const GENERIC = /^(sprzedam (mieszkanie|dom)\b.* - [\d,. ]+m|(mieszkanie|dom|kawalerka)( na sprzedaz)?, [\d,. ]+ ?m)/;

  const TITLE_WARNINGS = [
    [/udzial|(?<!pietro )\b1\/[2-9]\b(?! ?(pok|pietr))/, "Możliwa sprzedaż udziału"],
    [/syndyk|licytac|przetarg|upadlos|komorni[ck]|wywolawcz/, "Możliwa licytacja lub przetarg"],
    [/z lokatorami|lokatorem|dozywo|sluzebn|zasiedlon/, "Lokal może być zajęty"],
    [/\bm?tbs\b|partycypac|\bcesj|odstapi/, "Sprawdź formę własności"],
    [/rezerwac|zarezerwowan|sprzedane/, "Może być nieaktualne"],
  ];
  const PRICE_WARNING = "Cena wygląda na błędną";
  const MISMATCH_WARNING = "Cena i metraż się nie zgadzają";
  const SUSPICIOUS_WARNING = "Podejrzanie tanio: sprawdź stan prawny i metraż";

  const fold = (text) => !text ? "" : text.replace(/ł/g, "l").replace(/Ł/g, "L")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const foldTown = (town) => fold(town).replace(/[^a-z0-9 ]/g, " ").trim();
  const bucketOf = (area) => area < 40 ? "<40" : area < 60 ? "40-59" : area < 80 ? "60-79" : area < 120 ? "80-119" : "120+";
  const kilometres = (a, b) => Math.hypot((a[0] - b[0]) * 111.2,
    (a[1] - b[1]) * 111.2 * Math.cos(a[0] * Math.PI / 180));
  const onStreet = (listing) => listing.llp === "s" && Boolean(listing.ll);
  const disagrees = (listing) => Boolean(listing.price && listing.area && listing.price_per_m2)
    && Math.abs(listing.price / listing.area / listing.price_per_m2 - 1) > PRICE_AREA_TOLERANCE;
  const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));

  function median(sorted) {
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function cleanCut(listing) {
    const trail = (listing.price_history || []).filter((entry) => entry.price);
    if (trail.length < 2) return null;
    let cutDate = null;
    for (let i = 1; i < trail.length; i++) {
      if (trail[i].price > trail[i - 1].price) return null;
      if (trail[i].price < trail[i - 1].price) cutDate = trail[i].date;
    }
    const first = trail[0].price, last = trail[trail.length - 1].price;
    const pct = 100 * (1 - last / first);
    if (last !== listing.price || pct < 2 || pct > 25) return null;
    return { pct, abs: first - last, date: cutDate };
  }

  function splitByRooms(members) {
    const known = new Set(members.map((l) => l.rooms).filter((rooms) => rooms != null));
    if (known.size < 2) return [members];
    const byRooms = new Map();
    for (const listing of members) {
      const rooms = listing.rooms ?? "unknown";
      if (byRooms.has(rooms)) byRooms.get(rooms).push(listing);
      else byRooms.set(rooms, [listing]);
    }
    return [...byRooms.values()];
  }

  function splitByPlace(members) {
    const parts = [];
    for (const listing of members) {
      const fitting = onStreet(listing) ? parts.find((part) => {
        const anchor = part.find(onStreet);
        return !anchor || kilometres(anchor.ll, listing.ll) <= SAME_PLACE_KM;
      }) : parts[0];
      if (fitting) fitting.push(listing);
      else parts.push([listing]);
    }
    return parts;
  }

  function repeatsOnOnePortal(members) {
    if (members.length < 3) return false;
    const perPortal = new Map();
    for (const { source } of members) perPortal.set(source, (perPortal.get(source) || 0) + 1);
    return Math.max(...perPortal.values()) >= 3;
  }

  function groupRows(rows, townOf) {
    const byTown = new Map();
    const buckets = [];
    for (const listing of rows) {
      if (listing.development || listing.price == null || !listing.area || !listing.locality) continue;
      const place = `${listing.type}|${townOf(listing)}`;
      let sameTown = byTown.get(place);
      if (!sameTown) byTown.set(place, sameTown = new Map());
      const priceAndArea = Math.round(listing.price / 100) * AREA_KEY_SPAN + Math.floor(listing.area);
      const bucket = sameTown.get(priceAndArea);
      if (bucket) { bucket.push(listing); continue; }
      const members = [listing];
      sameTown.set(priceAndArea, members);
      buckets.push(members);
    }
    const groups = [];
    for (const bucket of buckets) {
      if (bucket.length === 1) { groups.push({ members: bucket, multiUnit: false }); continue; }
      for (const members of splitByRooms(bucket).flatMap(splitByPlace))
        groups.push({ members, multiUnit: repeatsOnOnePortal(members) });
    }
    return groups;
  }

  function describe(group, townOf) {
    if (group.ppm) return group;
    const { members } = group;
    group.town = townOf(members[0]);
    group.price = Math.min(...members.map((l) => l.price));
    group.area = Math.max(...members.map((l) => l.area));
    group.ppm = group.price / group.area;
    const placed = members.find(onStreet);
    group.ll = placed ? placed.ll : null;
    return group;
  }

  function comparable(group) {
    if (group.comparable === undefined) {
      group.titles = group.members.map((l) => fold(l.title));
      group.comparable = group.area >= 20 && group.area <= 120 && group.price >= 50000
        && !group.members.some(disagrees) && !group.titles.some((title) => JUNK.test(title));
    }
    return group.comparable;
  }

  function buildGrid(groups, townOf) {
    const grid = new Map();
    for (const group of groups) {
      if (group.members[0].type !== "flat") continue;
      describe(group, townOf);
      if (!group.ll) continue;
      group.row = Math.floor(group.ll[0] * CELLS_PER_LAT);
      group.column = Math.floor(group.ll[1] * CELLS_PER_LON);
      const cell = `${group.row}:${group.column}`;
      if (grid.has(cell)) grid.get(cell).push(group);
      else grid.set(cell, [group]);
    }
    return grid;
  }

  function peerPrices(group, grid) {
    const prices = [];
    for (let row = group.row - 1; row <= group.row + 1; row++) {
      for (let column = group.column - 1; column <= group.column + 1; column++) {
        for (const peer of grid.get(`${row}:${column}`) || []) {
          if (peer !== group && peer.town === group.town
              && peer.area >= 0.7 * group.area && peer.area <= 1.3 * group.area
              && kilometres(peer.ll, group.ll) <= RADIUS_KM && comparable(peer)) prices.push(peer.ppm);
        }
      }
    }
    return prices.sort((a, b) => a - b);
  }

  function measure(group, grid) {
    if (group.comparison !== undefined) return group.comparison;
    group.comparison = null;
    if (!group.ll || !comparable(group)) return null;
    const prices = peerPrices(group, grid);
    if (prices.length < MIN_PEERS) return null;
    const middle = median(prices);
    const cheaperPeers = prices.filter((price) => price < group.ppm).length;
    group.comparison = {
      n: prices.length,
      median: middle,
      pct: 100 * (group.ppm / middle - 1),
      step: Math.min(4, Math.floor(5 * cheaperPeers / prices.length)),
      radiusKm: RADIUS_KM,
      ppm: group.ppm,
      quarter: prices[Math.floor((prices.length - 1) * 0.25)],
    };
    return group.comparison;
  }

  function freshDeeds(group, rcnstats) {
    const town = rcnstats && rcnstats.towns && rcnstats.towns[group.town];
    const bucket = town && town.flat && town.flat[bucketOf(group.area)];
    const deeds = bucket && bucket.w;
    const lag = town && town.deeds ? town.deeds.lag : Infinity;
    return deeds && deeds.n >= MIN_DEEDS && lag <= MAX_REGISTER_LAG_DAYS ? deeds : null;
  }

  const belowDeeds = (group, deeds) => deeds ? 100 * (1 - group.ppm / deeds.med) : null;
  const firstSeen = (group) => group.members.map((l) => l.first_seen || "").sort()[0];
  const leadOf = (members) => members.find((l) => l.image) || members[0];

  function worthOf(group, grid, rcnstats, now) {
    if (group.multiUnit) return null;
    const comparison = measure(group, grid);
    if (!comparison) return null;
    const L = -comparison.pct;
    if (L < 10 || L > SUSPICIOUS_PCT || group.ppm > comparison.quarter) return null;
    const R = belowDeeds(group, freshDeeds(group, rcnstats));
    if (R == null || R < 0 || R > SUSPICIOUS_PCT) return null;
    if (group.titles.every((title) => GENERIC.test(title))) return null;
    if (group.titles.some((title) => NEEDS_WORK.test(title))) return null;
    const first = firstSeen(group);
    if (!((now - Date.parse(first)) / DAY_MS <= MAX_AGE_DAYS)) return null;
    const score = Math.min(L, 25) + Math.min(R, 25) / 2 + (group.members.some(cleanCut) ? 5 : 0);
    return { score, first, result: { lead: leadOf(group.members), L, R, n: comparison.n } };
  }

  function create(rows, { districts = {}, rcnstats = null, today } = {}) {
    const parsedToday = Date.parse(today);
    const now = Number.isFinite(parsedToday) ? parsedToday : Date.now();
    const townNames = new Map();
    const townOf = ({ locality }) => {
      let town = townNames.get(locality);
      if (town === undefined) townNames.set(locality, town = foldTown(districts[locality] || locality));
      return town;
    };
    const groups = groupRows(rows, townOf);
    const groupByRow = new Map();
    const remember = (group) => { for (const listing of group.members) groupByRow.set(listing, group); };
    for (const group of groups) if (group.members.length > 1) remember(group);
    let grid = null;
    let ranking = null;
    const peerGrid = () => {
      if (grid) return grid;
      for (const group of groups) if (group.members.length === 1 && group.members[0].type === "flat") remember(group);
      return grid = buildGrid(groups, townOf);
    };

    function groupOf(listing) {
      return groupByRow.get(listing) || { members: [listing], multiUnit: false };
    }

    function collapse(selected) {
      const present = new Map();
      for (const listing of selected) {
        const group = groupByRow.get(listing);
        if (!group || group.members.length === 1) continue;
        if (!present.has(group)) present.set(group, listing);
        else if (!present.get(group).image && listing.image) present.set(group, listing);
      }
      const shown = new Set();
      const leads = [];
      for (const listing of selected) {
        const group = groupByRow.get(listing);
        if (!group || group.members.length === 1) { leads.push(listing); continue; }
        if (shown.has(group)) continue;
        shown.add(group);
        leads.push(present.get(group));
      }
      return leads;
    }

    function compare(listing) {
      if (listing.type !== "flat") return null;
      const cells = peerGrid();
      const group = groupByRow.get(listing);
      return group ? measure(group, cells) : null;
    }

    function suspiciouslyCheap(listing) {
      const comparison = compare(listing);
      const group = groupByRow.get(listing);
      if (!group || listing.type !== "flat") return false;
      if (comparison && -comparison.pct > SUSPICIOUS_PCT) return true;
      const gap = belowDeeds(group, freshDeeds(group, rcnstats));
      return gap != null && gap > SUSPICIOUS_PCT;
    }

    function warnings(listing) {
      const { members, multiUnit } = groupOf(listing);
      const described = multiUnit ? [listing] : members;
      const titles = described.map((l) => fold(l.title));
      const found = TITLE_WARNINGS.filter(([pattern]) => titles.some((title) => pattern.test(title)))
        .map(([, text]) => text);
      const wrongPrice = listing.price != null && listing.price < 20000;
      const mismatch = described.some(disagrees);
      if (wrongPrice) found.push(PRICE_WARNING);
      if (mismatch) found.push(MISMATCH_WARNING);
      if (!wrongPrice && !mismatch && suspiciouslyCheap(listing)) found.push(SUSPICIOUS_WARNING);
      return found;
    }

    async function buildRanking() {
      await yieldToBrowser();
      const cells = peerGrid();
      const flats = groups.filter((group) => group.members[0].type === "flat");
      const worthwhile = [];
      for (let i = 0; i < flats.length; i++) {
        if (i % RANK_CHUNK === 0) await yieldToBrowser();
        const worth = worthOf(flats[i], cells, rcnstats, now);
        if (worth) worthwhile.push(worth);
      }
      worthwhile.sort((a, b) => b.score - a.score || b.first.localeCompare(a.first));
      return worthwhile.map((worth) => worth.result);
    }

    const rank = () => ranking || (ranking = buildRanking());
    return { collapse, groupOf, compare, rank, warnings };
  }

  root.RentgenWorth = { create, cleanCut };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RentgenWorth;
})(typeof globalThis !== "undefined" ? globalThis : this);
