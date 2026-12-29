"use strict";

async function boot() {
  let regional;
  try {
    const response = await regionCatalogRequest;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const catalog = await response.json();
    regional = (catalog.regions || []).find((entry) => entry.slug === REGION);
    if (!regional) {
      showRegionMessage("Nieznane województwo",
        `Nie znamy adresu „${REGION}”.`);
      return;
    }
    configureRegion(regional);
    wireRegionSelect(catalog.regions || []);
    $("#stats-link").href = RentgenRegion.pageUrl(REGION, "stats", document.baseURI);
    if (!regional.published) {
      showRegionMessage("Dane jeszcze nieopublikowane",
        `${regional.label} nie ma jeszcze bazy ofert. Wybierz inne województwo.`);
      return;
    }
  } catch (e) {
    showRegionMessage("Nie udało się wczytać listy województw",
      "Sprawdź połączenie z internetem.", true);
    return;
  }

  try {
    const storage = await RentgenStorage.resolve(regional, document.baseURI);
    DATA = storage.data;
    const mf = storage.pinned ? storage.manifest
      : await fetch(`${DATA}/manifest.json`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    state.v = mf && mf.v ? `?v=${mf.v}` : "";
    state.shards = (mf && mf.shards) || 64;
    state.archiveInfo = mf && mf.archive;
    if (mf && ![1, 2, 3].includes(mf.schema || 1)) throw new Error("Unsupported payload");
    const [listings, meta, rcnstats] = await Promise.all([
      mf ? fetch(`${DATA}/index.json${state.v}`).then((r) => r.json())
         : fetch(`${DATA}/listings.json`, { cache: "no-store" }).then((r) => r.json()),
      fetch(`${DATA}/meta.json`, { cache: "no-store" }).then((r) => r.json()).catch(() => null),
      fetch(`${DATA}/rcnstats.json`, { cache: "no-store" }).then((r) => r.json()).catch(() => null),
    ]);
    state.all = RentgenPayload.decode(listings);
    if (mf && state.all.length !== mf.count) throw new Error("Listing count mismatch");
    if (!mf) for (const l of state.all) l._full = true;
    state.byUrl = new Map(state.all.filter((l) => l.url).map((l) => [l.url, l]));
    state.rcnstats = rcnstats && rcnstats.towns ? rcnstats : null;
    state.stale = new Map(((state.rcnstats || {}).stale || []).map((s) => [s.town, s]));
    state.meta = meta;
    state.worth = buildComparison(meta);
    renderStats(meta);
  } catch (e) {
    showRegionMessage("Nie udało się wczytać danych regionu",
      `Nie możemy odczytać ofert: ${regional.label}. Sprawdź połączenie z internetem.`, true);
    return;
  }
  applyAnchorUi();
  buildSourceFilter();
  buildLocalityOptions();
  wireControls();
  wireFilterPanel();
  wireKW();
  wireLocality();
  wireChips();
  wireMap();
  restoreFilters();
  render();
  RentgenOffer.wire();
  RentgenOffer.openFromLocation();
}

function buildComparison(meta) {
  try {
    const today = (state.rcnstats && state.rcnstats.built) || (meta && meta.updated) || new Date().toISOString();
    return RentgenWorth.create(state.all, { districts: DISTRICTS, rcnstats: state.rcnstats, today: today.slice(0, 10) });
  } catch (e) { return null; }
}

function wireSkipLink() {
  $("#skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    $("#results").focus();
    $("#results").scrollIntoView();
  });
}

wireSkipLink();
boot();
