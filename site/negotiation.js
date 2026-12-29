(function (root) {
  "use strict";
  const PLN = new Intl.NumberFormat("pl-PL", { useGrouping: "always" });
  const PCT = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });
  const IMPLAUSIBLE_CUT = 30;
  const MIN_SAMPLE = 10;
  const DEEPEST_OPENING = 0.85;
  const CONFLICTING_SALE_DAYS = 180;
  const SOURCE = { otodom: "Otodom", olx: "OLX", gratka: "Gratka", morizon: "Morizon", "nieruchomosci-online": "Nieruchomości-online" };
  const zl = (value) => `${PLN.format(Math.round(value))} zł`;
  const pct = (value) => `${PCT.format(Math.abs(value))}%`;
  const roundThousand = (value) => Math.round(value / 1000) * 1000;
  const DAY_MS = 864e5;

  function daysSince(date, now) {
    const time = Date.parse(date);
    return Number.isFinite(time) ? Math.floor((now - time) / DAY_MS) : null;
  }

  function cheaperPortal(listing) {
    const offers = (listing.offers || []).filter((o) => typeof o.price === "number" && o.price > 0);
    if (offers.length < 2) return null;
    const sorted = offers.slice().sort((a, b) => a.price - b.price);
    const low = sorted[0], high = sorted[sorted.length - 1];
    if (high.price - low.price < Math.max(1000, low.price * 0.01)) return null;
    return { low, high };
  }

  function usablePeers(listing, peers) {
    return peers && peers.n >= MIN_SAMPLE && peers.median > 0 && typeof listing.price === "number" ? peers : null;
  }

  function priceArguments(listing, peers, buyer, seller) {
    if (!peers) return;
    const evidence = `mediana ${peers.n} podobnych ogłoszeń w promieniu ${PCT.format(peers.radiusKm)} km to ${zl(peers.median)}/m²`;
    if (peers.pct >= 10)
      buyer.push({ weight: 2, text: `Cena za m² jest o ${pct(peers.pct)} wyższa niż w podobnych ogłoszeniach w pobliżu: ${evidence}.` });
    else if (peers.pct <= -5)
      seller.push({ weight: 2, text: `Cena za m² jest o ${pct(peers.pct)} niższa niż w podobnych ogłoszeniach w pobliżu: ${evidence}. Trudno argumentować, że jest za droga.` });
    else
      seller.push({ weight: 1, text: `Cena za m² jest zbliżona do podobnych ogłoszeń w pobliżu: ${evidence}.` });
  }

  function freshness(days) {
    if (days === 0) return "Oferta jest nowa, dodana dziś";
    return `Oferta jest świeża (${days === 1 ? "1 dzień" : `${days} dni`})`;
  }

  function timeArguments(listing, gap, now, buyer, seller) {
    const days = listing.first_seen ? daysSince(listing.first_seen, now) : null;
    if (days == null || days < 0) return;
    const typical = gap && gap.med_days ? gap.med_days : null;
    if (typical && days >= Math.max(60, typical * 2))
      buyer.push({ weight: days >= 180 ? 3 : 2, text: `Ogłoszenie jest na rynku od ${days} dni, a typowa sprzedaż ${gap.where ? `(${gap.where})` : "w regionie"} następuje po ok. ${typical} dniach. Sprzedający czeka dłużej, niż zakładał.` });
    else if (days >= 90)
      buyer.push({ weight: days >= 180 ? 3 : 2, text: `Ogłoszenie jest na rynku od ${days} dni. Im dłużej wisi, tym chętniej sprzedający rozmawia o cenie.` });
    else if (days < 21)
      seller.push({ weight: 1, text: `${freshness(days)}. W pierwszych tygodniach sprzedający rzadko schodzą z ceny.` });
  }

  function implausibleDifference(listing) {
    const prices = (listing.price_history || []).map((entry) => entry.price).filter((price) => price > 0);
    if (typeof listing.price !== "number" || !prices.length) return null;
    const highest = Math.max(...prices);
    const difference = (highest - listing.price) / highest * 100;
    return difference >= IMPLAUSIBLE_CUT ? difference : null;
  }

  function historyArguments(listing, discount, buyer, notes) {
    const implausible = implausibleDifference(listing);
    if (implausible != null)
      notes.push(`Zanotowane ceny różnią się o ${pct(implausible)}. To raczej błąd lub zmiana zakresu ogłoszenia niż obniżka. Sprawdź historię, zanim użyjesz tego w rozmowie.`);
    else if (discount)
      buyer.push({ weight: 2, text: `Cena była już obniżana: o ${pct(discount.pct)} (${zl(discount.abs)}) od pierwszej zanotowanej. Sprzedający już raz ustąpił.` });
    if (listing.relisted)
      buyer.push({ weight: 2, text: listing.prev_price != null && listing.prev_price !== listing.price
        ? `Ogłoszenie zniknęło i wróciło na rynek (wcześniej za ${zl(listing.prev_price)}). Poprzednio nie znalazło kupca.`
        : "Ogłoszenie zniknęło i wróciło na rynek. Poprzednio nie znalazło kupca." });
    const portals = cheaperPortal(listing);
    if (portals)
      buyer.push({ weight: 3, text: `Ta sama nieruchomość na ${SOURCE[portals.low.source] || portals.low.source} kosztuje ${zl(portals.low.price)}, a na ${SOURCE[portals.high.source] || portals.high.source} ${zl(portals.high.price)}. Negocjuj od niższej ceny.` });
  }

  function isContradicted(sale, sales) {
    return sales.some((other) => other.price !== sale.price
      && Math.abs(Date.parse(other.date) - Date.parse(sale.date)) <= CONFLICTING_SALE_DAYS * DAY_MS);
  }

  function pastSales(listing) {
    const sales = (listing.sales || [])
      .filter((sale) => sale.kind === "past" && typeof sale.price === "number" && Number.isFinite(Date.parse(sale.date)))
      .sort((a, b) => a.date.localeCompare(b.date));
    const latest = sales[sales.length - 1] || null;
    const addresses = new Set(sales.map((sale) => sale.addr).filter(Boolean));
    const isCertain = (sale) => addresses.size < 2 && !isContradicted(sale, sales);
    return { sales, latest, certain: Boolean(latest) && isCertain(latest), isCertain, addresses: addresses.size };
  }

  function pastSaleArgument(listing, now, buyer) {
    const { latest, certain } = pastSales(listing);
    if (!certain || typeof listing.price !== "number") return;
    const years = daysSince(latest.date, now) / 365.25;
    const growth = (listing.price - latest.price) / latest.price * 100;
    if (years > 0 && years <= 12 && growth >= 25)
      buyer.push({ weight: 1, text: `Według aktu notarialnego ta nieruchomość zmieniła właściciela ${latest.date} za ${zl(latest.price)} (dopasowanie: ${latest.confidence || "nieznane"}). Teraz cena jest o ${pct(growth)} wyższa. Zapytaj, co uzasadnia różnicę, na przykład remont.` });
  }

  function gapArgument(gap, buyer) {
    if (!gap || gap.med_pct == null || gap.med_pct >= 0) return;
    buyer.push({ weight: 1, text: `${gap.where ? `${gap.where}:` : "W regionie"} sprzedaż kończy się typowo ${pct(gap.med_pct)} poniżej ostatniej ceny z ogłoszenia (liczba sprzedaży w rejestrze cen RCN: ${gap.n}). Negocjacje są tu normą.` });
  }

  function openingRange(listing, peers, gap) {
    if (typeof listing.price !== "number" || listing.development) return null;
    const parts = [];
    if (gap && gap.med_pct != null && gap.med_pct < 0)
      parts.push({ value: listing.price * (1 + gap.med_pct / 100), why: `typowe zejście z ceny ${pct(gap.med_pct)}` });
    const peerValue = peers && typeof listing.area === "number" ? peers.median * listing.area : null;
    if (peerValue != null && peerValue < listing.price)
      parts.push({ value: peerValue, why: `mediana podobnych ogłoszeń × powierzchnia = ${zl(peerValue)}` });
    if (!parts.length) return null;
    const floor = listing.price * DEEPEST_OPENING;
    const values = parts.map((p) => Math.min(listing.price, Math.max(floor, p.value)));
    const low = roundThousand(Math.min(...values));
    const high = roundThousand(Math.max(...values));
    if (high >= roundThousand(listing.price)) return null;
    return { low, high, why: parts.map((p) => p.why), capped: parts.some((p) => p.value < floor) };
  }

  function verdictOf(score, buyerCount, development, nearby) {
    if (!buyerCount && development) return { level: "weak", text: "Rynek pierwotny: negocjuj dodatki i warunki, cena deweloperska rzadko spada." };
    if (!buyerCount) return { level: "weak", text: "Dane nie dają argumentów za obniżką. Negocjuj raczej warunki (termin, wyposażenie) niż cenę." };
    if (score >= 5) return { level: "strong", text: "Mocna pozycja kupującego: masz konkretne argumenty za niższą ceną." };
    if (score >= 2) return { level: "moderate", text: "Umiarkowana pozycja: jest pole do negocjacji, ale nie licz na duży rabat." };
    if (!nearby) return { level: "weak", text: "Słaba pozycja: mamy mało argumentów za niższą ceną, licz na niewielkie ustępstwa." };
    if (nearby.pct <= -5) return { level: "weak", text: "Słaba pozycja: cena jest już niska na tle okolicy, licz na niewielkie ustępstwa." };
    return { level: "weak", text: "Słaba pozycja: cena wygląda rynkowo, licz na niewielkie ustępstwa." };
  }

  function assess(listing, { peers = null, gap = null, discount = null, now = Date.now() } = {}) {
    const usableGap = gap && gap.n >= MIN_SAMPLE ? gap : null;
    const nearby = usablePeers(listing, peers);
    const buyer = [], seller = [], notes = [];
    if (listing.development) {
      seller.push({ weight: 1, text: "Rynek pierwotny: deweloperzy rzadko obniżają cenę, częściej dokładają miejsce postojowe, komórkę lub wykończenie." });
    } else {
      historyArguments(listing, discount, buyer, notes);
      timeArguments(listing, usableGap, now, buyer, seller);
      gapArgument(usableGap, buyer);
      pastSaleArgument(listing, now, buyer);
    }
    priceArguments(listing, nearby, buyer, seller);
    buyer.sort((a, b) => b.weight - a.weight);
    seller.sort((a, b) => b.weight - a.weight);
    const score = buyer.reduce((sum, a) => sum + a.weight, 0) - seller.reduce((sum, a) => sum + a.weight, 0);
    return {
      verdict: verdictOf(score, buyer.length, Boolean(listing.development), nearby),
      buyer: buyer.map((a) => a.text),
      seller: seller.map((a) => a.text),
      range: openingRange(listing, nearby, usableGap),
      notes,
    };
  }

  function asText(result, listing) {
    const lines = [result.verdict.text, ""];
    result.buyer.forEach((text) => lines.push(`- ${text}`));
    if (result.range) {
      const span = result.range.low === result.range.high ? `ok. ${zl(result.range.low)}` : `${zl(result.range.low)}–${zl(result.range.high)}`;
      lines.push("", `Orientacyjna pierwsza propozycja: ${span} (cena w ogłoszeniu: ${zl(listing.price)}).`);
    }
    if (listing.url) lines.push("", listing.url);
    return lines.join("\n");
  }

  root.RentgenNegotiation = { assess, asText, pastSales, MIN_SAMPLE };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RentgenNegotiation;
})(typeof globalThis !== "undefined" ? globalThis : this);
