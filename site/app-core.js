"use strict";

const PLN = new Intl.NumberFormat("pl-PL", { useGrouping: "always" });
const SRC_LABEL = { otodom: "Otodom", olx: "OLX", gratka: "Gratka", morizon: "Morizon", "nieruchomosci-online": "Nieruchomości-online" };
const label = (s) => SRC_LABEL[s] || s;
const TYPE_LABEL = { house: "Domy", flat: "Mieszkania" };
const OWNER_LABEL = { private: "Od osoby prywatnej", agency: "Od biura" };
const HIST_LABEL = { relisted: "Wystawione ponownie", dropped: "Z obniżką", rcn: "Z aktem notarialnym", sold: "Archiwum", sold_rcn: "Sprzedane według aktu" };
const MARKET_LABEL = { secondary: "Rynek wtórny", primary: "Inwestycje" };
const inArchive = () => state.history === "sold" || state.history === "sold_rcn";

const REGION = RentgenRegion.fromLocation(location, "listings");
let DATA = `data/${REGION}`;

const regionCatalogRequest = fetch("data/regions.json", { cache: "no-store" });
regionCatalogRequest.catch(() => {});

let CFG = {};
let ANCHOR = null;
let DISTRICTS = {};
const configureRegion = (entry) => {
  CFG = entry || {};
  ANCHOR = CFG.anchor || null;
  DISTRICTS = CFG.districts || {};
};
const anchorLabel = () => (ANCHOR
  ? (ANCHOR.genitive || ANCHOR.name) : "");
const normLoc = (loc) => (!loc ? null : (DISTRICTS[loc] || loc));

const TOWN_COORDS = {
  "Gliwice": [50.2945, 18.6714], "Knurów": [50.2197, 18.6741], "Pyskowice": [50.3958, 18.6286],
  "Gierałtowice": [50.2069, 18.7333], "Pilchowice": [50.1814, 18.6047], "Sośnicowice": [50.2206, 18.5378],
  "Toszek": [50.4586, 18.5219], "Rudziniec": [50.2978, 18.4319], "Wielowieś": [50.4153, 18.5639],
  "Przyszowice": [50.2331, 18.7039], "Paniówki": [50.2206, 18.6919], "Chudów": [50.1947, 18.7256],
  "Żernica": [50.2050, 18.6200], "Zbrosławice": [50.3686, 18.7339], "Wieszowa": [50.3650, 18.8050],
  "Rzeczyce": [50.4000, 18.7200], "Tarnowskie Góry": [50.4456, 18.8625], "Tworóg": [50.4486, 18.7250],
  "Świerklaniec": [50.4072, 18.9072], "Radzionków": [50.3917, 18.9189], "Miasteczko Śląskie": [50.5036, 18.9558],
  "Ożarowice": [50.4661, 18.9803], "Kalety": [50.5503, 18.8806], "Zabrze": [50.3249, 18.7857],
  "Bytom": [50.3483, 18.9157], "Ruda Śląska": [50.2558, 18.8556], "Świętochłowice": [50.2917, 18.9181],
  "Chorzów": [50.2974, 18.9544], "Katowice": [50.2649, 19.0238], "Siemianowice Śląskie": [50.3079, 19.0292],
  "Piekary Śląskie": [50.3826, 18.9497], "Mysłowice": [50.2074, 19.1665], "Sosnowiec": [50.2863, 19.1041],
  "Czeladź": [50.3300, 19.0820], "Będzin": [50.3275, 19.1281], "Dąbrowa Górnicza": [50.3217, 19.1875],
  "Wojkowice": [50.3667, 19.0333], "Psary": [50.3614, 19.1497], "Bobrowniki": [50.3683, 19.0500],
  "Mikołów": [50.1672, 18.9006], "Łaziska Górne": [50.1497, 18.8431], "Orzesze": [50.1547, 18.7242],
  "Ornontowice": [50.1819, 18.7375], "Wyry": [50.1486, 18.9097], "Tychy": [50.1372, 18.9664],
  "Bieruń": [50.0894, 19.0900], "Lędziny": [50.1453, 19.1339], "Imielin": [50.1417, 19.1869],
  "Rybnik": [50.0972, 18.5463], "Żory": [50.0469, 18.7008], "Czerwionka-Leszczyny": [50.1497, 18.6747],
  "Gaszowice": [50.0728, 18.4544], "Jejkowice": [50.1131, 18.4831], "Lyski": [50.1064, 18.4047],
  "Świerklany": [50.0089, 18.6394], "Marklowice": [50.0292, 18.4956], "Kuźnia Raciborska": [50.2017, 18.3186],
  "Nędza": [50.1900, 18.3320],
  "Nakło Śląskie": [50.4486, 18.9050], "Orzech": [50.3833, 18.9333], "Nowe Chechło": [50.4242, 18.8200],
  "Rogoźnik": [50.3922, 19.0100], "Sarnów": [50.3556, 19.1700],
  "Turza Śląska": [50.0181, 18.4500], "Kobiór": [50.0600, 18.9400], "Suszec": [50.0000, 18.7400],
  "Czyżowice": [50.0000, 18.4200], "Wodzisław Śląski": [50.0036, 18.4708], "Jastrzębie-Zdrój": [49.9550, 18.5733],
  "Racibórz": [50.0917, 18.2192], "Pszczyna": [49.9794, 18.9447], "Czechowice-Dziedzice": [49.9106, 18.9994],
  "Rydułtowy": [50.0578, 18.4108], "Lubliniec": [50.6678, 18.6886], "Kędzierzyn-Koźle": [50.3494, 18.2261],
  "Myszków": [50.5750, 19.3225], "Goczałkowice-Zdrój": [49.9447, 18.9500], "Skoczów": [49.8000, 18.7900],
  "Bielsko-Biała": [49.8224, 19.0469], "Cieszyn": [49.7497, 18.6300], "Żywiec": [49.6875, 19.1922],
  "Ustroń": [49.7236, 18.8100], "Wisła": [49.6561, 18.8600], "Brenna": [49.7270, 18.9050],
  "Częstochowa": [50.8118, 19.1203], "Zawiercie": [50.4875, 19.4318], "Jaworzno": [50.2050, 19.2742],
  "Kłobuck": [50.9097, 18.9319], "Łazy": [50.4272, 19.3958], "Poręba": [50.4644, 19.3856],
  "Blachownia": [50.7758, 19.0289], "Koniecpol": [50.7833, 19.6833], "Lubomia": [50.0386, 18.3300],
};
function haversine(a, b) {
  const R = 6371, p = Math.PI / 180;
  const dLa = (b[0] - a[0]) * p, dLo = (b[1] - a[1]) * p;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * p) * Math.cos(b[0] * p) * Math.sin(dLo / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
function distOf(l) {
  if (!ANCHOR || !l) return null;
  if (Array.isArray(l.ll) && l.ll.length === 2) return haversine(ANCHOR.ll, l.ll);
  const c = REGION === "slaskie" ? TOWN_COORDS[normLoc(l.locality)] : null;
  return c ? haversine(ANCHOR.ll, c) : null;
}

const state = { all: [], archive: null, type: "all", source: "all", owner: "all", history: "all", market: "all", distance: "all", sort: "newest", localities: [], kwOnly: false, pick: false, onlyNew: false, worth: null, ranking: null };
const kwLinks = RentgenKWLinks.create();
const kwListing = l => ({ url: l.url, type: l.type, locality: normLoc(l.locality) });
const kwOf = l => kwLinks.get(kwListing(l));
let locOptions = [];
const FILTER_KEY = RentgenRegion.storageKey("rentgen.filters.v2", REGION);

const $ = (sel) => document.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cssEsc = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&");

function pluralPl(count, one, few, many) {
  if (count === 1) return one;
  const tens = count % 100, units = count % 10;
  return units >= 2 && units <= 4 && !(tens >= 12 && tens <= 14) ? few : many;
}

function dayMonth(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString("pl-PL", { day: "numeric", month: "long" }) : "";
}

function apply() {
  state.onlyNew = false;
  $("#restored").hidden = true;
  persist();
  render();
  returnToResultsTop();
}

function focusIfLost(selector) {
  const active = document.activeElement;
  if (active && active !== document.body && active.getClientRects().length) return;
  const target = $(selector);
  if (target) target.focus({ preventScroll: true });
}

function returnToResultsTop() {
  const head = $("#results-head");
  if (head.getBoundingClientRect().top < 0) head.scrollIntoView({ block: "start" });
}

function showRegionMessage(title, body, canRetry = false) {
  ["#controls", "#results-head"].forEach((selector) => { $(selector).hidden = true; });
  const grid = $("#grid");
  grid.setAttribute("aria-busy", "false");
  grid.innerHTML = `<div class="empty" role="alert"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p>
    <div class="empty-actions">${canRetry ? '<button type="button" class="button button-primary" id="retry-region">Spróbuj ponownie</button>' : ""}
    <a class="button" href="./">Wybierz województwo</a></div></div>`;
  if (canRetry) $("#retry-region").onclick = () => location.reload();
}

function wireRegionSelect(entries) {
  const select = $("#region-select");
  if (!select) return;
  select.replaceChildren(...entries.map((entry) => {
    const option = document.createElement("option");
    option.value = entry.slug;
    option.textContent = entry.label + (entry.published ? "" : " (brak danych)");
    option.selected = entry.slug === REGION;
    return option;
  }));
  select.addEventListener("change", () => {
    location.href = RentgenRegion.pageUrl(
      select.value, "listings", document.baseURI);
  });
}
