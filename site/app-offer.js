(function (root) {
  "use strict";
  const PUSHED = "rentgenOffer";
  const POSITION_TEXTS = [
    "Cena za m² jest wśród najtańszych 20% podobnych ogłoszeń.",
    "Cena za m² jest niższa niż w większości podobnych ogłoszeń.",
    "Cena za m² jest pośrodku podobnych ogłoszeń.",
    "Cena za m² jest wyższa niż w większości podobnych ogłoszeń.",
    "Cena za m² jest wśród najdroższych 20% podobnych ogłoszeń.",
  ];
  const WARNING_QUESTIONS = new Map([
    ["Możliwa sprzedaż udziału", "Czy sprzedawana jest cała nieruchomość, czy tylko udział? Kto ma pozostałe udziały?"],
    ["Możliwa licytacja lub przetarg", "Kto prowadzi sprzedaż i jakie są jej zasady: termin, wadium, cena wywoławcza?"],
    ["Lokal może być zajęty", "Kto teraz mieszka w lokalu i kiedy będzie on wolny?"],
    ["Sprawdź formę własności", "Co dokładnie kupuję: własność, prawo spółdzielcze, partycypację w TBS czy umowę z deweloperem?"],
    ["Może być nieaktualne", "Czy oferta jest nadal aktualna?"],
    ["Cena wygląda na błędną", "Jaka jest pełna cena i co dokładnie obejmuje?"],
    ["Cena i metraż się nie zgadzają", "Jaki jest metraż według księgi wieczystej i czy cena dotyczy całości?"],
    ["Podejrzanie tanio: sprawdź stan prawny i metraż", "Skąd tak niska cena? Czy w księdze wieczystej są długi, służebności albo współwłaściciele?"],
  ]);
  const MAX_QUESTIONS = 5;

  let dialog = null;
  let current = null;
  let returnFocus = null;
  let locationRequest = 0;

  const rootElement = () => dialog.querySelector(".offer");
  const part = (name) => dialog.querySelector(`[data-part="${name}"]`);

  function imageIdentity(url) {
    return String(url).replace(/^(https?:\/\/[^/:]+):\d+/, "$1").replace(/;s=.*$/, "");
  }

  function photosOf(l) {
    const photos = (l.photo_urls || []).slice();
    if (!photos.length) return l.image ? [l.image] : [];
    const face = l.image ? photos.findIndex((url) => imageIdentity(url) === imageIdentity(l.image)) : -1;
    if (face > 0) photos.unshift(...photos.splice(face, 1));
    return photos;
  }

  function photosHtml(l) {
    const photos = photosOf(l);
    if (!photos.length)
      return `<p class="offer-nophoto">${!l._full && l.ph_n ? "Wczytujemy zdjęcia…" : "Bez zdjęcia"}</p>`;
    const title = escapeHtml(titleOf(l));
    const slides = photos.map((url, i) =>
      `<li><img ${i ? 'loading="lazy"' : ""} decoding="async" src="${escapeHtml(url)}" alt="Zdjęcie ${i + 1} z ${photos.length}: ${title}"></li>`).join("");
    const controls = photos.length > 1 ? `<div class="photo-controls">
        <button type="button" class="photo-step" data-step="-1" aria-label="Poprzednie zdjęcie">‹</button>
        <span class="photo-count">1 / ${photos.length}</span>
        <button type="button" class="photo-step" data-step="1" aria-label="Następne zdjęcie">›</button>
      </div>` : "";
    return `<ul class="photo-strip" tabindex="0" aria-label="Zdjęcia">${slides}</ul>${controls}`;
  }

  const slideIndex = (strip) => Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth));

  function syncPhotoCount(strip) {
    const count = dialog.querySelector(".photo-count");
    if (count) count.textContent = `${Math.min(strip.children.length, slideIndex(strip) + 1)} / ${strip.children.length}`;
  }

  function stepPhoto(button) {
    const strip = dialog.querySelector(".photo-strip");
    const total = strip.children.length;
    const next = (slideIndex(strip) + Number(button.dataset.step) + total) % total;
    strip.scrollTo({ left: next * strip.clientWidth });
  }

  function dropFailedPhoto(image) {
    const strip = image.closest(".photo-strip");
    if (!strip) return;
    image.closest("li").remove();
    if (!strip.children.length) part("photos").innerHTML = '<p class="offer-nophoto">Bez zdjęcia</p>';
    else if (strip.children.length === 1) dialog.querySelector(".photo-controls")?.remove();
    else syncPhotoCount(strip);
  }

  function sellerKind(l) {
    if (l.development || l.is_private == null) return "";
    return l.is_private ? "ogłoszenie prywatne" : "ogłoszenie biura";
  }

  function fullPlaceOf(l) {
    const place = placeOf(l);
    const addsStreet = l._full && l.street && !foldTown(place).includes(foldTown(l.street));
    return [place, addsStreet ? l.street : ""].filter(Boolean).join(", ");
  }

  function summaryHtml(l) {
    const outcome = outcomeSentence(l);
    const facts = [factsOf(l), sellerKind(l)].filter(Boolean).join(" · ");
    const place = fullPlaceOf(l);
    const spread = hasPriceSpread(l)
      ? `<p class="offer-spread">Ta sama nieruchomość ma też cenę ${zlotys(l.price_max)} w innym ogłoszeniu.</p>` : "";
    const warnings = warningsFor(l);
    return `${outcome ? `<p class="offer-outcome">${escapeHtml(outcome)}</p>` : ""}
      <p class="offer-price"><b>${priceLabel(l)}</b>${l.price_per_m2 != null ? ` <span>${perMetre(l.price_per_m2)}</span>` : ""}</p>
      ${spread}
      ${facts ? `<p class="offer-facts">${escapeHtml(facts)}</p>` : ""}
      ${place ? `<p class="offer-place">${escapeHtml(place)}</p>` : ""}
      <h2 id="offer-title">${escapeHtml(titleOf(l))}</h2>
      ${warnings.length ? `<ul class="offer-warnings" aria-label="Ostrzeżenia">${warnings.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>` : ""}`;
  }

  function actionsHtml(l) {
    if (!l.url) return "";
    const saved = isSaved(l);
    return `<div class="offer-actions">
      <button type="button" class="save-btn offer-save" aria-pressed="${saved}">${BOOKMARK}<span>${saved ? "Zapisane" : "Zapisz"}</span></button>
      ${outsideLink(l.url, `Otwórz: ${escapeHtml(label(l.source))}`, "offer-external")}
    </div>`;
  }

  function wedgeHtml(comparison) {
    return `<div class="wedge-scale" role="img" aria-label="${POSITION_TEXTS[comparison.step]}">
      <div class="wedge">${wedgeSteps(comparison.step)}</div>
      <div class="wedge-ends"><span>najtańsze</span><span>najdroższe</span></div>
    </div>`;
  }

  function noComparisonReason(l) {
    if (l.delisted) return "Ta oferta jest już w archiwum, więc nie porównujemy jej z obecnymi ogłoszeniami.";
    if (l.type !== "flat") return "Domy zbyt różnią się działką i stanem, żeby porównać je po cenie za metr.";
    if (l.development) return "Nie porównujemy mieszkań od dewelopera z ofertami z rynku wtórnego.";
    if (l.price == null || !l.area) return "W ogłoszeniu brakuje ceny lub metrażu.";
    if (warningsFor(l).length) return "Dane lub tytuł ogłoszenia budzą wątpliwości, więc cena nie jest porównywalna.";
    if (!groupFor(l).members.some((member) => member.llp === "s")) return "Ogłoszenie nie podaje dokładnego położenia.";
    return "W promieniu 1,5 km jest za mało podobnych ogłoszeń albo ta oferta jest nietypowa.";
  }

  const deedBenchOf = (l) => l.type === "flat" ? benchOf(l) : null;

  function deedTown(l) {
    const towns = (state.rcnstats && state.rcnstats.towns) || {};
    return towns[foldTown(normLoc(l.locality))] || null;
  }

  function priceLine(name, value, className = "") {
    return `<div class="${className}"><dt>${name}</dt><dd>${value}</dd></div>`;
  }

  function priceLines(l, comparison, bench) {
    const own = comparison ? comparison.ppm : ppmOf(l);
    const lines = [
      own ? priceLine("Ta oferta", perMetre(own), "is-own") : "",
      comparison ? priceLine("Podobne ogłoszenia, środkowa cena", perMetre(comparison.median)) : "",
      bench ? priceLine("Akty notarialne (rejestr cen RCN)", `${PLN.format(Math.round(bench.p25))}–${perMetre(bench.p75)}`) : "",
    ].filter(Boolean);
    return lines.length > 1 ? `<dl class="price-lines">${lines.join("")}</dl>` : "";
  }

  function deedNote(l, bench) {
    if (l.type !== "flat") return "Dla domów nie mamy wiarygodnych cen z aktów.";
    if (!bench) return "Za mało aktów notarialnych dla tej miejscowości i metrażu.";
    const deeds = (deedTown(l) || {}).deeds;
    const amount = (perSquareMetre) => PLN.format(Math.round(perSquareMetre * l.area / 1000) * 1000);
    const total = `, czyli ${amount(bench.p25)}–${amount(bench.p75)} zł za ${PLN.format(l.area)} m²`;
    const market = l.development ? "rynek pierwotny" : "rynek wtórny";
    const months = state.rcnstats.window_months || 24;
    const scope = `${normLoc(l.locality)}, mieszkania ${BUCKET_LABEL[bench.bucket]}, ${market}`;
    const count = `${PLN.format(bench.n)} ${polishForm(bench.n, "akt", "akty", "aktów")} z ostatnich ${months} miesięcy`;
    return `${scope}: ${count}${deeds && deeds.last ? `, ostatni z ${plainDate(deeds.last)}` : ""}. Połowa cen mieści się w tym zakresie${total}.`;
  }

  function staleNote(l) {
    const stale = l.type === "flat" ? staleOf(l.locality) : null;
    return stale ? `<p class="offer-caution">Rejestr dla tej miejscowości kończy się ${plainDate(stale.last)}. Nowszych transakcji jeszcze w nim nie ma.</p>` : "";
  }

  function comparisonHtml(l) {
    const comparison = comparisonFor(l);
    const bench = deedBenchOf(l);
    const verdict = comparison
      ? `<p class="offer-verdict">${escapeHtml(comparisonSentence(comparison))}</p>${wedgeHtml(comparison)}`
      : `<p class="offer-verdict is-missing">Za mało danych, żeby uczciwie porównać.</p><p class="offer-note">${noComparisonReason(l)}</p>`;
    const caveat = comparison
      ? '<p class="offer-note">Porównujemy cenę za m² mieszkań o zbliżonej powierzchni w tej samej miejscowości. Nie znamy ich stanu ani stanu prawnego.</p>' : "";
    return `${verdict}${priceLines(l, comparison, bench)}
      <p class="offer-note">${escapeHtml(deedNote(l, bench))}</p>${staleNote(l)}${caveat}
      <a class="offer-more" href="${escapeHtml(RentgenRegion.pageUrl(REGION, "stats", document.baseURI))}">Zobacz statystyki cen</a>`;
  }

  function recordedPrices(l) {
    return (l.price_history || []).filter((entry) => entry.price)
      .filter((entry, i, all) => i === 0 || entry.price !== all[i - 1].price);
  }

  function priceTrail(trail) {
    if (trail.length < 2) return "";
    const rows = trail.map((entry, i) => {
      const change = i ? entry.price - trail[i - 1].price : 0;
      const difference = change ? `<span class="${change < 0 ? "is-down" : "is-up"}">${change < 0 ? "−" : "+"}${zlotys(Math.abs(change))}</span>` : "";
      return `<li><span class="tl-date">${plainDate(entry.date) || "bez daty"}</span><b>${zlotys(entry.price)}</b>${difference}</li>`;
    });
    return `<ol class="price-trail">${rows.join("")}</ol>`;
  }

  function priceStory(l, trail) {
    if (l.price == null) return trail.length ? `Ostatnia zanotowana cena: ${zlotys(trail[trail.length - 1].price)}.` : "";
    const cut = RentgenWorth.cleanCut(l);
    if (cut) return `Cena spadła o ${zlotys(cut.abs)} (${Math.round(cut.pct)}%).`;
    if (trail.length > 1) return "Cena się zmieniała.";
    return trail.length ? `Nie zanotowaliśmy zmiany ceny od ${plainDate(trail[0].date)}.` : "";
  }

  function marketStory(l) {
    const days = daysOnMarket(l);
    if (days == null) return "";
    const since = plainDate(l.first_seen);
    if (l.delisted) return `Była na rynku ${countedDays(days)}, od ${since} do ${plainDate(l.delisted)}.`;
    return days ? `Na rynku od ${days === 1 ? "1 dnia" : countedDays(days)}, od ${since}.` : "Na rynku od dziś.";
  }

  function relistStory(l) {
    if (!l.relisted) return "";
    return l.prev_price != null && l.prev_price !== l.price
      ? `Wystawiona ponownie. Wcześniej kosztowała ${zlotys(l.prev_price)}.` : "Wystawiona ponownie.";
  }

  function pastSalesHtml(l) {
    const { sales, latest, certain, addresses } = RentgenNegotiation.pastSales(l);
    if (!latest) return "";
    if (certain)
      return `<p>Poprzednia sprzedaż według aktu notarialnego: <b>${zlotys(latest.price)}</b>, ${plainDate(latest.date)}
        (dopasowanie: ${escapeHtml(latest.confidence || "nieznane")}).</p>`;
    const heading = addresses > 1
      ? "Możliwe wcześniejsze transakcje, adres nie jest pewny" : "Możliwe wcześniejsze transakcje w tym budynku";
    return `<div class="past-sales"><p>${heading}:</p><ul>${sales.map((sale) =>
      `<li>${plainDate(sale.date)}: <b>${zlotys(sale.price)}</b></li>`).join("")}</ul></div>`;
  }

  function historyHtml(l) {
    const trail = recordedPrices(l);
    const story = [priceStory(l, trail), marketStory(l), relistStory(l)].filter(Boolean).join(" ");
    return `<p>${escapeHtml(story)}</p>${priceTrail(trail)}${pastSalesHtml(l)}`;
  }

  function timelineHtml(l) {
    const count = l._full ? (l.timeline || []).length : l.tl_n || 0;
    if (!count) return "";
    return `<details class="tl"><summary>Wszystkie zdarzenia (${count})</summary>
      <div class="tl-body">${l._full ? tlBody(l) : "<p>Wczytujemy historię…</p>"}</div></details>`;
  }

  function missingFactQuestions(l) {
    const comparison = comparisonFor(l);
    const days = daysOnMarket(l);
    return [
      l.price == null ? "Jaka jest cena?" : "",
      l.area == null ? "Jaki jest metraż według księgi wieczystej?" : "",
      l.type === "house" && l.plot_area == null ? "Jaka jest powierzchnia działki i jaki ma dostęp do drogi?" : "",
      hasPriceSpread(l) ? `Która cena jest aktualna: ${zlotys(l.price)} czy ${zlotys(l.price_max)}?` : "",
      l.relisted ? "Dlaczego oferta wróciła na rynek? Czy poprzedni kupujący się wycofał?" : "",
      comparison && comparison.pct <= CARD_WORTH_PCT ? "Co wymaga remontu i skąd niższa cena niż w okolicy?" : "",
      days != null && days >= LONG_ON_MARKET_DAYS * 2 ? "Co powstrzymało dotychczasowych oglądających?" : "",
      l.development ? "Kiedy jest odbiór i co obejmuje cena: miejsce postojowe, komórkę, wykończenie?" : "",
      l.type === "flat" && l.llp !== "s" && !l.street ? "Jaki jest dokładny adres i piętro?" : "",
      l.type === "flat" && !l.development ? "Ile wynosi czynsz i co obejmuje? Czy planowane są remonty budynku?" : "",
      l.type === "house" ? "Czym ogrzewany jest dom i ile to kosztuje rocznie?" : "",
      "Jaki jest numer księgi wieczystej? Czy są w niej hipoteki lub służebności?",
    ].filter(Boolean);
  }

  function questionsHtml(l) {
    const fromWarnings = warningsFor(l).map((text) => WARNING_QUESTIONS.get(text)).filter(Boolean);
    const questions = [...fromWarnings, ...missingFactQuestions(l)].slice(0, MAX_QUESTIONS);
    return `<ul class="offer-questions">${questions.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>`;
  }

  function relatedHtml(l) {
    const { members, multiUnit } = groupFor(l);
    const others = members.filter((member) => member !== l && member.url);
    if (!others.length) return "";
    const heading = multiUnit ? "Podobne oferty w tej cenie, mogą to być różne lokale" : "Prawdopodobnie ta sama oferta";
    return `<h4>${heading}</h4>${others.map((member) =>
      offerRow(member.url, (member.sources || [member.source]).map(label).join(", "), member.price, titleOf(member))).join("")}`;
  }

  function adsHtml(l) {
    const { members, multiUnit } = groupFor(l);
    const count = members.reduce((sum, member) => sum + adCountOf(member), 0);
    return `<details class="offers" open><summary>${multiUnit ? "Ogłoszenia i podobne lokale" : "Ogłoszenia"} (${count})</summary>
      <div class="offers-body">${offersRows(l)}</div><div class="offer-related">${relatedHtml(l)}</div></details>`;
  }

  const section = (heading, name, body, extra = "") =>
    `<section class="offer-part"><h3>${heading}</h3><div data-part="${name}">${body}</div>${extra}</section>`;

  function negotiationSection(l) {
    if (l.delisted || l.price == null) return "";
    return `<section class="offer-part"><details class="nego" open><summary>Rozmowa o cenie</summary>
      <div class="nego-body">${negoBody(l)}</div></details></section>`;
  }

  function offerHtml(l) {
    return `<div class="offer${l.delisted ? " is-gone" : ""}"${listingIdentity(l)}>
      <div class="offer-top">
        <div class="offer-photos" data-part="photos">${photosHtml(l)}</div>
        <div class="offer-summary" data-part="summary">${summaryHtml(l)}</div>
        <div class="detail-load-status" role="status"></div>
      </div>
      ${actionsHtml(l)}
      <div class="offer-sections">
        ${section("Na tle podobnych", "comparison", comparisonHtml(l))}
        ${section("Historia ceny", "history", historyHtml(l), timelineHtml(l))}
        ${l.delisted ? "" : section("O co zapytać", "questions", questionsHtml(l))}
        ${negotiationSection(l)}
        <section class="offer-part">${adsHtml(l)}</section>
        <section class="offer-part">${pinBlock(l)}${kwBlock(l)}</section>
      </div>
    </div>`;
  }

  function messageHtml(title, body) {
    return `<div class="offer offer-message"><h2 id="offer-title">${title}</h2>${body}</div>`;
  }

  function fill(html) {
    dialog.querySelector(".offer-scroll").innerHTML = html;
    const strip = dialog.querySelector(".photo-strip");
    if (strip) strip.addEventListener("scroll", () => syncPhotoCount(strip), { passive: true });
  }

  function showDialog() {
    if (!dialog.open) dialog.showModal();
  }

  function updateLoadedParts(l) {
    if (current !== l || !l._full) return;
    const updates = { summary: summaryHtml, history: historyHtml, questions: questionsHtml };
    if (photosOf(l).length > 1 || !dialog.querySelector(".photo-strip")) updates.photos = photosHtml;
    for (const [name, html] of Object.entries(updates)) if (part(name)) part(name).innerHTML = html(l);
    const strip = dialog.querySelector(".photo-strip");
    if (strip) strip.addEventListener("scroll", () => syncPhotoCount(strip), { passive: true });
  }

  function showDetailsMissing(l) {
    if (current !== l) return;
    const texts = { ".offer-nophoto": "Nie mamy teraz zdjęć tej oferty.", ".tl-body": "Nie udało się wczytać historii.",
      ".nego-pending": "Nie sprawdziliśmy cen na innych portalach." };
    for (const [selector, text] of Object.entries(texts)) {
      const element = dialog.querySelector(selector);
      if (element) element.textContent = text;
    }
  }

  async function completeDetails(l) {
    if (l._full) return;
    await fillCardDetails(rootElement());
    if (l._full) updateLoadedParts(l);
    else showDetailsMissing(l);
  }

  async function retryDetails() {
    const l = current;
    try { await loadDetails(l); } catch (error) { return; }
    updateLoadedParts(l);
  }

  function withoutOffer(url) {
    url.searchParams.delete("o");
    url.searchParams.delete("a");
    return url;
  }

  function pushOffer(l) {
    const url = withoutOffer(new URL(location.href));
    url.searchParams.set(l.detail_key ? "a" : "o", l.detail_key || l.url);
    history.pushState({ [PUSHED]: true }, "", url.pathname + url.search + url.hash);
  }

  function open(l, { push = true } = {}) {
    if (!dialog) wire();
    if (!dialog.open) returnFocus = document.activeElement;
    locationRequest++;
    current = l;
    fill(offerHtml(l));
    showDialog();
    dialog.querySelector(".offer-scroll").scrollTop = 0;
    if (push) pushOffer(l);
    return completeDetails(l);
  }

  function cardLinkOf(l) {
    return l && [...document.querySelectorAll("#grid .card")]
      .find((element) => listingFrom(element) === l)?.querySelector(".card-link");
  }

  function hide() {
    const closed = current;
    current = null;
    locationRequest++;
    if (dialog.open) dialog.close();
    const target = returnFocus && returnFocus !== document.body && returnFocus.isConnected ? returnFocus : cardLinkOf(closed);
    returnFocus = null;
    if (target) target.focus({ preventScroll: true });
  }

  function leaveOfferAddress() {
    if (history.state && history.state[PUSHED]) { history.back(); return; }
    const url = withoutOffer(new URL(location.href));
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }

  function close() {
    if (!dialog || !dialog.open) return;
    hide();
    leaveOfferAddress();
  }

  function openDetailNames() {
    return [...dialog.querySelectorAll("details")].filter((element) => element.open).map((element) => element.className);
  }

  function focusedClassIn(scroller) {
    const focused = document.activeElement;
    return focused !== scroller && scroller.contains(focused) ? focused.className : null;
  }

  function restoreFocus(scroller, className) {
    const candidates = [...scroller.querySelectorAll("button, a, input")];
    const target = candidates.find((element) => className && element.className === className)
      || scroller.querySelector(".kw-attach") || scroller;
    target.focus({ preventScroll: true });
  }

  function refresh() {
    if (!dialog || !dialog.open || !current) return;
    const scroller = dialog.querySelector(".offer-scroll");
    const position = scroller.scrollTop, opened = new Set(openDetailNames());
    const focusedClass = focusedClassIn(scroller);
    const pinForm = dialog.querySelector(".pin-form");
    fill(offerHtml(current));
    dialog.querySelectorAll("details").forEach((element) => { element.open = opened.has(element.className); });
    const freshForm = dialog.querySelector(".pin-form");
    if (pinForm && freshForm) freshForm.replaceWith(pinForm);
    scroller.scrollTop = position;
    if (focusedClass !== null) restoreFocus(scroller, focusedClass);
    completeDetails(current);
  }

  function requestedOffer() {
    const params = new URLSearchParams(location.search);
    if (params.get("o")) return { url: params.get("o") };
    return params.get("a") ? { archiveKey: params.get("a") } : null;
  }

  async function findRequested({ url, archiveKey }) {
    if (url) return (state.byUrl && state.byUrl.get(url)) || null;
    await loadArchive();
    return (state.archiveByKey && state.archiveByKey.get(archiveKey)) || null;
  }

  function showMissing({ url }) {
    const query = url ? `?u=${encodeURIComponent(url)}` : "";
    fill(messageHtml("Nie widzimy tej oferty w najnowszych danych",
      `<p>Mogła zniknąć z portalu albo zmienić adres po aktualizacji.</p>
       <p><a class="offer-btn" href="sprawdz.html${escapeHtml(query)}">Sprawdź link do ogłoszenia</a></p>`));
  }

  function showFailure() {
    fill(messageHtml("Nie udało się wczytać oferty",
      '<p>Sprawdź połączenie z internetem.</p><p><button type="button" class="offer-btn offer-retry">Spróbuj ponownie</button></p>'));
  }

  async function openFromLocation() {
    const requested = requestedOffer();
    if (!requested) { if (dialog && dialog.open) hide(); return; }
    if (!dialog) wire();
    const request = ++locationRequest;
    current = null;
    if (requested.archiveKey && !state.archive) {
      fill(messageHtml("Wczytujemy ofertę…", ""));
      showDialog();
    }
    try {
      const l = await findRequested(requested);
      if (request !== locationRequest) return;
      if (l) { open(l, { push: false }); return; }
      showMissing(requested);
    } catch (error) {
      if (request !== locationRequest) return;
      showFailure();
    }
    showDialog();
  }

  function announce(text) {
    const status = document.querySelector("#offer-notice") || document.createElement("p");
    status.id = "offer-notice";
    status.setAttribute("role", "status");
    (dialog.open ? dialog : document.body).append(status);
    status.textContent = text;
    clearTimeout(announce.timer);
    announce.timer = setTimeout(() => { status.textContent = ""; }, 5000);
  }

  function syncSaveButtons() {
    document.querySelectorAll(".save-btn").forEach((button) => {
      const l = listingFrom(button);
      if (!l) return;
      const saved = isSaved(l);
      button.setAttribute("aria-pressed", String(saved));
      const text = button.querySelector("span");
      if (text) text.textContent = saved ? "Zapisane" : "Zapisz";
    });
  }

  function toggleSaved(button) {
    const l = listingFrom(button);
    if (!l) return;
    const savedMembers = savedMembersOf(l);
    for (const target of savedMembers.length ? savedMembers : [l]) RentgenSaved.toggle(target, REGION);
    if (isSaved(l) === savedMembers.length > 0) announce("Nie udało się zapisać w tej przeglądarce.");
    syncSaveButtons();
  }

  async function copyArguments(button) {
    try {
      await navigator.clipboard.writeText(RentgenNegotiation.asText(negotiationOf(current), current));
      button.textContent = "Skopiowano";
    } catch (error) {
      button.textContent = "Nie udało się skopiować";
    }
    setTimeout(() => { button.textContent = "Kopiuj argumenty"; }, 2500);
  }

  function handleDialogClick(event) {
    if (event.target === dialog || event.target.closest(".offer-close")) { close(); return; }
    const button = event.target.closest("button");
    if (!button || handlePinClick(event)) return;
    if (button.matches(".photo-step")) stepPhoto(button);
    else if (button.matches(".nego-copy")) copyArguments(button);
    else if (button.matches(".offer-retry")) openFromLocation();
  }

  function openFromCard(event) {
    const link = event.target.closest(".card-link");
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const l = listingFrom(link);
    if (!l) return;
    event.preventDefault();
    open(l);
  }

  function handleNativeClose() {
    if (!current || dialog.open) return;
    hide();
    leaveOfferAddress();
  }

  function createDialog() {
    dialog = document.createElement("dialog");
    dialog.id = "offer";
    dialog.setAttribute("aria-labelledby", "offer-title");
    dialog.innerHTML = `<div class="offer-bar"><button type="button" class="offer-close">Wróć do listy</button></div>
      <div class="offer-scroll" tabindex="-1" autofocus></div>`;
    document.body.append(dialog);
  }

  function wire() {
    if (dialog) return;
    createDialog();
    document.querySelector("#grid")?.addEventListener("click", openFromCard);
    document.addEventListener("click", (event) => {
      const button = event.target.closest(".save-btn");
      if (button) toggleSaved(button);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target.closest(".detail-load-status button")) retryDetails();
    }, true);
    dialog.addEventListener("click", handleDialogClick);
    dialog.addEventListener("cancel", (event) => {
      if (event.target !== dialog) return;
      event.preventDefault();
      close();
    });
    dialog.addEventListener("close", handleNativeClose);
    dialog.addEventListener("error", (event) => {
      if (event.target instanceof HTMLImageElement) dropFailedPhoto(event.target);
    }, true);
    window.addEventListener("popstate", openFromLocation);
    RentgenSaved.onChange(syncSaveButtons);
  }

  root.RentgenOffer = { open, close, refresh, wire, openFromLocation };
})(typeof globalThis !== "undefined" ? globalThis : this);
