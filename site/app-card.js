"use strict";

const LONG_ON_MARKET_DAYS = 90;
const CARD_WORTH_PCT = -10;
const SAME_PRICE_PCT = 3;
const MAX_CARD_SIGNALS = 2;

const longDate = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function plainDate(value) {
  const time = Date.parse(String(value || "").slice(0, 10));
  return Number.isFinite(time) ? longDate.format(time) : "";
}

function polishForm(count, one, few, many) {
  const tail = count % 100, last = count % 10;
  if (count === 1) return one;
  return last >= 2 && last <= 4 && (tail < 12 || tail > 14) ? few : many;
}
const countedAds = (n) => `${PLN.format(n)}\u00a0${polishForm(n, "ogłoszenie", "ogłoszenia", "ogłoszeń")}`;
const countedRooms = (n) => `${n} ${polishForm(n, "pokój", "pokoje", "pokoi")}`;
const countedPeers = (n) => `${PLN.format(n)} ${polishForm(n, "podobne ogłoszenie", "podobne ogłoszenia", "podobnych ogłoszeń")}`;
const countedDays = (n) => `${PLN.format(n)} ${n === 1 ? "dzień" : "dni"}`;
const zlotys = (value) => `${PLN.format(Math.round(value))} zł`;
const perMetre = (value) => `${PLN.format(Math.round(value))} zł/m²`;

const BOOKMARK = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 3.5h12v17l-6-4.6-6 4.6z"/></svg>';

function daysOnMarket(l) {
  const start = Date.parse(l.first_seen);
  const end = l.delisted ? Date.parse(l.delisted) : Date.now();
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.floor((end - start) / 864e5)) : null;
}

const groupFor = (l) => state.worth ? state.worth.groupOf(l) : { members: [l], multiUnit: false };
const warningsFor = (l) => state.worth ? state.worth.warnings(l) : [];
const comparisonFor = (l) => state.worth && !l.delisted ? state.worth.compare(l) : null;

const adCountOf = (l) => l.offers_n || (l.offers || []).length || 1;

function groupLabel(l) {
  const { members, multiUnit } = groupFor(l);
  if (members.length < 2) return "";
  if (multiUnit)
    return `${members.length} ${polishForm(members.length, "podobna oferta", "podobne oferty", "podobnych ofert")} w tej cenie, mogą to być różne lokale`;
  return `Prawdopodobnie ta sama oferta: ${countedAds(members.reduce((sum, member) => sum + adCountOf(member), 0))}`;
}

function comparisonSentence(comparison) {
  const radius = `w promieniu ${PLN.format(comparison.radiusKm)} km`;
  const difference = Math.round(Math.abs(comparison.pct));
  if (Math.abs(comparison.pct) < SAME_PRICE_PCT)
    return `Cena na poziomie podobnych ogłoszeń ${radius} (porównaliśmy ${PLN.format(comparison.n)})`;
  return `${difference}% ${comparison.pct < 0 ? "taniej" : "drożej"} niż ${countedPeers(comparison.n)} ${radius}`;
}

function outcomeSentence(l) {
  if (l.sold && l.sold.price != null)
    return `Sprzedane według aktu notarialnego: ${zlotys(l.sold.price)}, ${plainDate(l.sold.date)}`;
  if (l.sold) return "Sprzedane według aktu notarialnego";
  return l.delisted ? `Zniknęło z portali ${plainDate(l.delisted)}` : "";
}

function wedgeSteps(step) {
  return Array.from({ length: 5 }, (_, i) => `<i class="wedge-step${i === step ? " is-here" : ""}"></i>`).join("");
}

function cardSignals(l) {
  const outcome = outcomeSentence(l);
  if (outcome) return [{ kind: l.sold ? "sold" : "gone", text: outcome }];
  const signals = [];
  const [warning] = warningsFor(l);
  if (warning) signals.push({ kind: "warning", text: warning });
  const comparison = warning ? null : comparisonFor(l);
  if (comparison && comparison.pct <= CARD_WORTH_PCT)
    signals.push({ kind: "worth", text: comparisonSentence(comparison), step: comparison.step });
  const cut = RentgenWorth.cleanCut(l);
  if (cut) signals.push({ kind: "cut", text: `Cena spadła o ${zlotys(cut.abs)} (${Math.round(cut.pct)}%)` });
  const days = daysOnMarket(l);
  if (days != null && days >= LONG_ON_MARKET_DAYS) signals.push({ kind: "days", text: `Na rynku od ${countedDays(days)}` });
  const label = groupLabel(l);
  if (label) signals.push({ kind: "group", text: label });
  return signals.slice(0, MAX_CARD_SIGNALS);
}

function signalItem({ kind, text, step }) {
  const wedge = step == null ? "" : `<span class="wedge wedge-small" aria-hidden="true">${wedgeSteps(step)}</span>`;
  return `<li class="signal signal-${kind}">${wedge}${escapeHtml(text)}</li>`;
}

const hasPriceSpread = (l) => l.price != null && l.price_max != null && l.price_max > l.price;

function priceLabel(l) {
  if (l.price == null) return "Zapytaj o cenę";
  return `${hasPriceSpread(l) ? "od " : ""}${PLN.format(Math.round(l.price))} zł`;
}

function factsOf(l) {
  return [
    l.area != null ? `${PLN.format(l.area)} m²` : null,
    l.rooms != null ? countedRooms(l.rooms) : null,
    l.type === "house" ? "dom" : null,
    l.type === "house" && l.plot_area != null ? `działka ${PLN.format(l.plot_area)} m²` : null,
    l.development ? "od dewelopera" : null,
  ].filter(Boolean).join(" · ");
}

const placeOf = (l) => [normLoc(l.locality), l.district].filter(Boolean).join(", ");
const titleOf = (l) => String(l.title || "").trim() || "Oferta bez tytułu";

function offerHref(l) {
  const url = new URL(RentgenRegion.pageUrl(REGION, "listings", document.baseURI));
  if (l.detail_key) url.searchParams.set("a", l.detail_key);
  else url.searchParams.set("o", l.url || "");
  return url.pathname + url.search;
}

const listingIdentity = (l) =>
  `${l.url ? ` data-href="${escapeHtml(l.url)}"` : ""}${l.detail_key ? ` data-detail="${escapeHtml(l.detail_key)}"` : ""}`;

function listingFrom(element) {
  const root = element && element.closest("[data-href], [data-detail]");
  if (!root) return null;
  if (root.dataset.detail) return (state.archiveByKey && state.archiveByKey.get(root.dataset.detail)) || null;
  return (state.byUrl && state.byUrl.get(root.dataset.href)) || null;
}

function savedMembersOf(l) {
  const { members, multiUnit } = groupFor(l);
  const sameOffer = multiUnit ? [l] : [...new Set([l, ...members])];
  return sameOffer.filter((member) => member.url && RentgenSaved.has(member.url));
}
const isSaved = (l) => savedMembersOf(l).length > 0;

function cardPhoto(l) {
  return l.image
    ? `<div class="card-photo"><img loading="lazy" decoding="async" src="${escapeHtml(l.image)}" alt="Zdjęcie: ${escapeHtml(titleOf(l))}"></div>`
    : "";
}

function card(l) {
  const title = titleOf(l);
  const saved = isSaved(l);
  const ppm = l.price_per_m2 != null ? `<span class="card-ppm">${perMetre(l.price_per_m2)}</span>` : "";
  const facts = factsOf(l), place = placeOf(l), signals = cardSignals(l);
  return `<article class="card${l.image ? "" : " no-photo"}${l.delisted ? " is-gone" : ""}"${listingIdentity(l)}>
    ${cardPhoto(l)}
    ${l.url ? `<button type="button" class="save-btn" aria-pressed="${saved}" aria-label="Zapisz ofertę: ${escapeHtml(title)}">${BOOKMARK}</button>` : ""}
    <div class="card-body">
      <p class="card-price"><b>${priceLabel(l)}</b> ${ppm}</p>
      ${facts ? `<p class="card-facts">${escapeHtml(facts)}</p>` : ""}
      ${place ? `<p class="card-place">${escapeHtml(place)}</p>` : ""}
      <h3 class="card-title"><a class="card-link" href="${escapeHtml(offerHref(l))}">${escapeHtml(title)}</a></h3>
      ${signals.length ? `<ul class="card-signals">${signals.map(signalItem).join("")}</ul>` : ""}
      <p class="card-nophoto">Bez zdjęcia</p>
    </div>
  </article>`;
}

const outsideLink = (url, html, className = "") =>
  `<a${className ? ` class="${className}"` : ""} href="${escapeHtml(url)}" target="_blank" rel="noopener">${html}</a>`;

function offerRow(url, portals, price, note) {
  return outsideLink(url, `<span class="offer-portal">${escapeHtml(portals)}</span>
    <b class="offer-row-price">${price != null ? zlotys(price) : "Zapytaj o cenę"}</b>
    ${note ? `<span class="offer-row-note">${escapeHtml(note)}</span>` : ""}`, "offer-row");
}

function offersRows(l) {
  const offers = (l.offers || []).filter((offer) => offer.url);
  if (!offers.length) return l.url ? offerRow(l.url, label(l.source), l.price, "") : "";
  const cheapest = l.cheapest && l.cheapest.url;
  return offers.map((offer) => offerRow(offer.url, label(offer.source), offer.price, [
    hasPriceSpread(l) && offer.url === cheapest ? "najtaniej" : "",
    offer.created ? `dodane ${plainDate(offer.created)}` : "",
  ].filter(Boolean).join(" · "))).join("");
}

const eventPortal = (event) => {
  const name = escapeHtml(event.source ? label(event.source) : "portalu");
  return event.url ? outsideLink(event.url, name) : name;
};

function deedDetails(event) {
  const bits = [
    event.market ? `rynek ${escapeHtml(event.market)}` : "",
    event.confidence ? `dopasowanie: ${escapeHtml(event.confidence)}` : "",
    event.addr ? escapeHtml(event.addr) : "",
    event.dz ? outsideLink(`https://mapy.geoportal.gov.pl/imap/Imgp_2.html?identifyParcel=${encodeURIComponent(event.dz)}`,
      `działka ${escapeHtml(event.dz)}`) : "",
  ].filter(Boolean);
  return bits.length ? `<span class="tl-src">${bits.join(" · ")}</span>` : "";
}

function timelineText(event, certainPastSale) {
  const price = event.price != null ? `<b>${zlotys(event.price)}</b>` : "";
  const withPrice = (text) => price ? `${text}: ${price}` : text;
  switch (event.kind) {
    case "sale_past":
      return withPrice(certainPastSale ? "Sprzedaż według aktu notarialnego" : "Możliwa wcześniejsza transakcja") + deedDetails(event);
    case "sale":
      return withPrice("Sprzedane według aktu notarialnego") + deedDetails(event);
    case "listed":
      return withPrice(`Wystawione na ${eventPortal(event)}`);
    case "relist":
      return withPrice(`Wystawione ponownie na ${eventPortal(event)}`);
    case "price":
      return withPrice(`Nowa cena na ${eventPortal(event)}`);
    case "archived":
      return `Ogłoszenie zakończone na ${eventPortal(event)}`;
    case "delisted":
      return "Zniknęło z portali";
    default:
      return escapeHtml(event.kind || "Zdarzenie");
  }
}

function tlBody(l) {
  const { isCertain } = RentgenNegotiation.pastSales(l);
  const rows = (l.timeline || []).map((event) =>
    `<li><span class="tl-date">${plainDate(event.date) || "bez daty"}</span><span class="tl-what">${timelineText(event, isCertain(event))}</span></li>`);
  return rows.length ? `<ol class="tl-list">${rows.join("")}</ol>` : "<p>Brak zapisanych zdarzeń.</p>";
}

function negotiationOf(l) {
  const gap = gapStatOf(l);
  return RentgenNegotiation.assess(l, {
    peers: comparisonFor(l), gap: gap && gap.where ? { ...gap, where: normLoc(l.locality) } : gap, discount: RentgenWorth.cleanCut(l),
  });
}

const textList = (items) =>
  items.length ? `<ul class="nego-list">${items.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>` : "";

function openingOffer(range) {
  if (!range) return "";
  const amount = range.low === range.high
    ? `ok. ${zlotys(range.low)}` : `${PLN.format(range.low)}–${zlotys(range.high)}`;
  return `<div class="nego-range"><p>Orientacyjna pierwsza propozycja <b>${amount}</b></p>
    <details class="nego-how"><summary>Jak to policzyliśmy</summary>
      ${textList(range.why)}
      <p>${range.capped ? "Nie schodzimy niżej niż 15% poniżej ceny z ogłoszenia, bo większa obniżka na start zwykle kończy rozmowę. " : ""}To wskazówka do rozmowy, nie ustalenie wartości. Stan techniczny, piętro, księga wieczysta i okolica mogą uzasadniać inną cenę.</p>
    </details></div>`;
}

function negoBody(l) {
  const result = negotiationOf(l);
  const seller = result.seller.length
    ? `<details class="nego-seller"><summary>Co przemawia za sprzedającym (${result.seller.length})</summary>${textList(result.seller)}</details>` : "";
  const notes = result.notes.map((note) => `<p class="nego-note">${escapeHtml(note)}</p>`).join("");
  const pending = l._full ? "" : `<p class="nego-pending">Sprawdzamy jeszcze ceny na innych portalach…</p>`;
  return `<p class="nego-verdict ${result.verdict.level}">${escapeHtml(result.verdict.text)}</p>
    ${textList(result.buyer)}${openingOffer(result.range)}${seller}${notes}${pending}
    ${result.buyer.length ? `<button type="button" class="nego-copy offer-btn">Kopiuj argumenty</button>` : ""}`;
}

document.addEventListener("error", (event) => {
  const owner = event.target instanceof HTMLImageElement && event.target.closest(".card");
  if (owner) owner.classList.add("no-photo");
}, true);
