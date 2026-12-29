"use strict";

let lmap = null, offerLayer = null, leafletLoading = null, mapFitted = false;

function loadCss(href) {
  const el = document.createElement("link");
  el.rel = "stylesheet"; el.href = href;
  document.head.appendChild(el);
}

function loadJs(src) {
  return new Promise((ok, err) => {
    const el = document.createElement("script");
    el.src = src; el.onload = ok; el.onerror = err;
    document.head.appendChild(el);
  });
}

function ensureLeaflet() {
  if (window.L && window.L.markerClusterGroup) return Promise.resolve();
  if (!leafletLoading) {
    loadCss("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css");
    loadCss("https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css");
    loadCss("https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css");
    leafletLoading = loadJs("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js")
      .then(() => loadJs("https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js"))
      .catch((error) => { leafletLoading = null; throw error; });
  }
  return leafletLoading;
}

const themeColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function initMap() {
  if (lmap) return;
  $("#map").replaceChildren();
  const firstLocated = state.all.find((listing) => Array.isArray(listing.ll));
  const center = ANCHOR?.ll || firstLocated?.ll || [52.1, 19.4];
  lmap = L.map("map").setView(center, ANCHOR ? 9 : 7);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(lmap);
  offerLayer = L.markerClusterGroup({
    chunkedLoading: true, maxClusterRadius: 60, disableClusteringAtZoom: 16, showCoverageOnHover: false,
    iconCreateFunction: (cluster) => clusterIcon(offersIn(cluster)),
  });
  lmap.addLayer(offerLayer);
}

const offersIn = (cluster) => cluster.getAllChildMarkers()
  .reduce((total, marker) => total + (marker.options.offerCount || 1), 0);

function clusterIcon(count) {
  const text = PLN.format(count);
  return L.divIcon({ className: "map-cluster", html: escapeHtml(text), iconSize: [Math.max(44, 20 + text.length * 8), 44] });
}

function townIcon({ name, count }) {
  return L.divIcon({
    className: "map-town", html: `<span>${escapeHtml(name)} <b>${PLN.format(count)}</b></span>`, iconSize: [180, 44],
  });
}

function townsOf(rows) {
  const towns = new Map();
  for (const l of rows) {
    const name = normLoc(l.locality) || "Miejsce bez nazwy";
    if (!towns.has(name)) towns.set(name, { name, count: 0, places: new Map() });
    const town = towns.get(name), place = l.ll.join(",");
    town.count++;
    town.places.set(place, (town.places.get(place) || 0) + 1);
  }
  return [...towns.values()].map(({ name, count, places }) => ({
    name, count, ll: [...places].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number),
  }));
}

function townText({ name, count }) {
  return `${name}: ${PLN.format(count)} ${pluralPl(count, "oferta", "oferty", "ofert")}, dokładne miejsce nieznane`;
}

function townMarker(town) {
  const marker = L.marker(town.ll, {
    icon: townIcon(town), title: townText(town), alt: townText(town), offerCount: town.count,
  });
  return marker.bindPopup(() => townPopup(town), { maxWidth: 260 });
}

function townPopup(town) {
  const box = document.createElement("div"), text = document.createElement("p"), button = document.createElement("button");
  text.textContent = townText(town);
  button.type = "button";
  button.className = "button";
  button.textContent = "Pokaż na liście";
  button.onclick = () => {
    setMap(false);
    state.localities = knownLocalities([town.name]);
    renderLocalityList("");
    apply();
  };
  box.append(text, button);
  return box;
}

function offerPin(l) {
  const mine = Boolean(l.url) && RentgenSaved.has(l.url);
  const pin = L.circleMarker(l.ll, {
    radius: mine ? 10 : 8, weight: mine ? 2 : 1,
    color: themeColor(mine ? "--on-pen" : "--surface"), fillColor: themeColor(mine ? "--pen" : "--action"), fillOpacity: 1,
  });
  return pin.on("click", () => RentgenOffer.open(l, { push: true }));
}

function updateMapMarkers() {
  if (!lmap || !state.mapOn) return;
  const located = view.filter((l) => Array.isArray(l.ll));
  const pins = located.filter((l) => l.llp === "s").map(offerPin);
  const towns = townsOf(located.filter((l) => l.llp !== "s"));
  offerLayer.clearLayers();
  offerLayer.addLayers([...towns.map(townMarker), ...pins]);
  showMapLegend(pins.length, located.length - pins.length, view.length - located.length);
  if (!mapFitted && located.length) {
    lmap.fitBounds(L.latLngBounds(located.map((l) => l.ll)).pad(0.05));
    mapFitted = true;
  }
}

function showMapLegend(exact, approximate, missing) {
  $("#map-legend").innerHTML = [
    `<span><i></i>oferty ze znaną ulicą: ${PLN.format(exact)}</span>`,
    `<span><i class="town"></i>znamy tylko miejscowość: ${PLN.format(approximate)}</span>`,
    `<span><i class="mine"></i>zapisane przez Ciebie</span>`,
    missing ? `<span>bez miejsca na mapie: ${PLN.format(missing)}</span>` : "",
  ].join("");
}

function setMap(on) {
  state.mapOn = on;
  $("#map-wrap").hidden = !on;
  $("#map-btn").setAttribute("aria-expanded", String(on));
  $("#map-btn").textContent = on ? "Ukryj mapę" : "Mapa";
  if (!on) return;
  if (!lmap) $("#map").innerHTML = `<p class="empty" role="status">Wczytujemy mapę…</p>`;
  ensureLeaflet().then(() => {
    if (!state.mapOn) return;
    initMap();
    lmap.invalidateSize();
    updateMapMarkers();
  }).catch(showMapFailure);
}

function showMapFailure() {
  $("#map").innerHTML = `<div class="empty" role="alert"><h2>Nie udało się wczytać mapy</h2>
    <button type="button" class="button button-primary" id="retry-map">Spróbuj ponownie</button></div>`;
  $("#retry-map").onclick = () => setMap(true);
}

function wireMap() {
  $("#map-btn").addEventListener("click", () => setMap(!state.mapOn));
}
