(function (root) {
  "use strict";
  const PLN = new Intl.NumberFormat("pl-PL");
  const PCT = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });
  const IMPLAUSIBLE_CUT = 30;
  const MIN_SAMPLE = 10;
  const DEEPEST_OPENING = 0.85;
  const SOURCE = { otodom: "Otodom", olx: "OLX", gratka: "Gratka", morizon: "Morizon", "nieruchomosci-online": "n-online" };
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

  function rcnPoint(listing, bench) {
    if (!bench || bench.n < MIN_SAMPLE || typeof listing.area !== "number") return null;
    const ppm = typeof listing.price_per_m2 === "number" ? listing.price_per_m2
      : typeof listing.price === "number" ? listing.price / listing.area : null;
    return ppm == null ? null : { ppm, gap: bench.gapPct, value: bench.med * listing.area };
  }

  function priceArguments(listing, bench, buyer, seller) {
    const point = rcnPoint(listing, bench);
    if (!point) return;
    const where = `${bench.label || "podobne"} w: ${bench.townName}`;
    const evidence = `${where} sprzedawały się po ${zl(bench.med)}/m² (mediana ${bench.n} aktów notarialnych), ta oferta: ${zl(point.ppm)}/m²`;
    if (point.gap >= 10)
      buyer.push({ weight: point.gap >= 20 ? 3 : 2, text: `Cena jest o ${pct(point.gap)} wyższa niż w transakcjach: ${evidence}.` });
    else if (point.gap <= -5)
      seller.push({ weight: 2, text: `Cena jest o ${pct(point.gap)} niższa niż w transakcjach: ${evidence}. Trudno argumentować, że jest za droga.` });
    else
      seller.push({ weight: 1, text: `Cena za m² jest w typowym zakresie (ceny ofertowe zwykle są kilka procent wyższe od transakcyjnych): ${evidence}.` });
  }

  function timeArguments(listing, gap, now, buyer, seller) {
    const days = listing.first_seen ? daysSince(listing.first_seen, now) : null;
    if (days == null || days < 0) return;
    const typical = gap && gap.med_days ? gap.med_days : null;
    if (typical && days >= Math.max(60, typical * 2))
      buyer.push({ weight: days >= 180 ? 3 : 2, text: `Ogłoszenie jest na rynku od ${days} dni, a typowa sprzedaż ${gap.where ? `w: ${gap.where}` : "w regionie"} następuje po ok. ${typical} dniach. Sprzedający czeka dłużej, niż zakładał.` });
    else if (days >= 90)
      buyer.push({ weight: days >= 180 ? 3 : 2, text: `Ogłoszenie jest na rynku od ${days} dni. Im dłużej wisi, tym chętniej sprzedający rozmawia o cenie.` });
    else if (days < 21)
      seller.push({ weight: 1, text: `Oferta jest świeża (${days} dni). W pierwszych tygodniach sprzedający rzadko schodzą z ceny.` });
  }

  function historyArguments(listing, discount, buyer, notes) {
    if (discount && discount.pct >= IMPLAUSIBLE_CUT)
      notes.push(`Zanotowane ceny różnią się o ${pct(discount.pct)} — to raczej błąd lub zmiana zakresu ogłoszenia niż obniżka. Sprawdź historię, zanim użyjesz tego w rozmowie.`);
    else if (discount && discount.pct >= 1)
      buyer.push({ weight: 2, text: `Cena była już obniżana: o ${pct(discount.pct)} (${zl(discount.abs)}) od najwyższej zanotowanej. Sprzedający już raz ustąpił.` });
    if (listing.relisted)
      buyer.push({ weight: 2, text: listing.prev_price != null && listing.prev_price !== listing.price
        ? `Ogłoszenie zniknęło i wróciło na rynek (wcześniej za ${zl(listing.prev_price)}). Poprzednio nie znalazło kupca.`
        : "Ogłoszenie zniknęło i wróciło na rynek. Poprzednio nie znalazło kupca." });
    const portals = cheaperPortal(listing);
    if (portals)
      buyer.push({ weight: 3, text: `Ta sama nieruchomość na ${SOURCE[portals.low.source] || portals.low.source} kosztuje ${zl(portals.low.price)}, a na ${SOURCE[portals.high.source] || portals.high.source} ${zl(portals.high.price)}. Negocjuj od niższej ceny.` });
  }

  function pastSaleArgument(listing, now, buyer) {
    const past = (listing.sales || []).filter((s) => s.kind === "past" && typeof s.price === "number" && s.date);
    const sale = past[past.length - 1];
    if (!sale || typeof listing.price !== "number") return;
    const years = daysSince(sale.date, now) / 365.25;
    const growth = (listing.price - sale.price) / sale.price * 100;
    if (years > 0 && years <= 12 && growth >= 25)
      buyer.push({ weight: 1, text: `Według aktu notarialnego ta nieruchomość zmieniła właściciela ${sale.date} za ${zl(sale.price)} (dopasowanie: ${sale.confidence || "nieznane"}). Teraz cena jest o ${pct(growth)} wyższa — zapytaj, co uzasadnia różnicę (remont?).` });
  }

  function gapArgument(gap, buyer) {
    if (!gap || gap.med_pct == null || gap.med_pct >= 0) return;
    buyer.push({ weight: 1, text: `${gap.where ? `W: ${gap.where}` : "W regionie"} sprzedaż kończy się typowo ${pct(gap.med_pct)} poniżej ostatniej ceny z ogłoszenia (${gap.n} sprzedaży wg RCN). Negocjacje są tu normą.` });
  }

  function openingRange(listing, bench, gap) {
    if (typeof listing.price !== "number" || listing.development) return null;
    const parts = [];
    if (gap && gap.med_pct != null && gap.med_pct < 0)
      parts.push({ value: listing.price * (1 + gap.med_pct / 100), why: `typowe zejście z ceny ${pct(gap.med_pct)}` });
    const point = rcnPoint(listing, bench);
    if (point && point.gap > 0 && point.value < listing.price)
      parts.push({ value: point.value, why: `mediana transakcji × powierzchnia = ${zl(point.value)}` });
    if (!parts.length) return null;
    const floor = listing.price * DEEPEST_OPENING;
    const values = parts.map((p) => Math.min(listing.price, Math.max(floor, p.value)));
    const low = roundThousand(Math.min(...values));
    const high = roundThousand(Math.max(...values));
    if (high >= roundThousand(listing.price)) return null;
    return { low, high, why: parts.map((p) => p.why), capped: parts.some((p) => p.value < floor) };
  }

  function verdictOf(score, buyerCount, development) {
    if (!buyerCount && development) return { level: "weak", text: "Rynek pierwotny — negocjuj dodatki i warunki, cena deweloperska rzadko spada." };
    if (!buyerCount) return { level: "weak", text: "Dane nie dają argumentów za obniżką — negocjuj raczej warunki (termin, wyposażenie) niż cenę." };
    if (score >= 5) return { level: "strong", text: "Mocna pozycja kupującego — masz konkretne argumenty za niższą ceną." };
    if (score >= 2) return { level: "moderate", text: "Umiarkowana pozycja — jest pole do negocjacji, ale bez dużych rabatów." };
    return { level: "weak", text: "Słaba pozycja — cena wygląda rynkowo, licz na niewielkie ustępstwa." };
  }

  function assess(listing, { bench = null, gap = null, discount = null, stale = null, now = Date.now() } = {}) {
    const usableGap = gap && gap.n >= MIN_SAMPLE ? gap : null;
    const buyer = [], seller = [], notes = [];
    if (listing.development) {
      seller.push({ weight: 1, text: "Rynek pierwotny: deweloperzy rzadko obniżają cenę, częściej dokładają miejsce postojowe, komórkę lub wykończenie." });
    } else {
      historyArguments(listing, discount, buyer, notes);
      timeArguments(listing, usableGap, now, buyer, seller);
      gapArgument(usableGap, buyer);
      pastSaleArgument(listing, now, buyer);
    }
    priceArguments(listing, bench, buyer, seller);
    if (stale) notes.push(`Rejestr RCN dla: ${stale.name} kończy się ${stale.last} — nowsze transakcje nie są jeszcze widoczne.`);
    buyer.sort((a, b) => b.weight - a.weight);
    seller.sort((a, b) => b.weight - a.weight);
    const score = buyer.reduce((sum, a) => sum + a.weight, 0) - seller.reduce((sum, a) => sum + a.weight, 0);
    return {
      verdict: verdictOf(score, buyer.length, Boolean(listing.development)),
      buyer: buyer.map((a) => a.text),
      seller: seller.map((a) => a.text),
      range: openingRange(listing, bench, usableGap),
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

  root.RentgenNegotiation = { assess, asText, MIN_SAMPLE };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RentgenNegotiation;
})(typeof globalThis !== "undefined" ? globalThis : this);
