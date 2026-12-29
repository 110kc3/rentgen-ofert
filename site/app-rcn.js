"use strict";

const OWNER_KEY = "rentgen.owner.v1";
function readOwnerMode() {
  const requested = new URLSearchParams(location.search).get("owner") === "1";
  try {
    if (requested) localStorage.setItem(OWNER_KEY, "1");
    return localStorage.getItem(OWNER_KEY) === "1";
  } catch (e) {
    return requested;
  }
}
const ownerMode = readOwnerMode();

function ownerPinControls(l) {
  if (!ownerMode) return "";
  const [flag, name] = l.type === "flat" ? ["--pietro", "Piętro"] : ["--dzialka", "Działka m²"];
  return `<div class="pin-owner">
    <label class="pin-field"><span>${name}</span><input class="pin-x" data-flag="${flag}" inputmode="numeric" autocomplete="off"></label>
    <button type="button" class="pin-copy offer-btn">Kopiuj komendę</button>
    <p class="pin-hint">Komenda do terminala przypina adres do ogłoszenia na stałe.</p>
  </div>`;
}

function pinBlock(l) {
  if (!l.url) return "";
  return `<details class="pinbox">
    <summary>Znasz adres? Sprawdź akty</summary>
    <div class="pin-form"
         data-url="${escapeHtml(l.url)}" data-area="${l.area ?? ""}"
         data-type="${escapeHtml(l.type)}" data-loc="${escapeHtml(normLoc(l.locality) || "")}"
         data-rooms="${l.rooms ?? ""}">
      <p class="pin-hint">Pokażemy akty notarialne (rejestr cen RCN) dla budynku. Pytamy bezpośrednio serwisy GUGiK, więc adres trafia tylko do nich.</p>
      <div class="pin-fields">
        <label class="pin-field"><span>Ulica</span><input class="pin-ul" autocomplete="off" value="${escapeHtml(l.street || "")}"></label>
        <label class="pin-field pin-number"><span>Numer</span><input class="pin-nr" autocomplete="off"></label>
      </div>
      <button type="button" class="pin-check offer-btn">Sprawdź akty</button>
      ${ownerPinControls(l)}
      <div class="pin-results" role="status" hidden></div>
    </div>
  </details>`;
}

async function fetchGugik(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`GUGiK HTTP ${response.status}`);
  return response;
}

async function uugResolve(loc, ul, nr) {
  const addr = `${loc}, ${ul} ${nr}`.trim();
  const r = await fetchGugik("https://services.gugik.gov.pl/uug/?request=GetAddress&address=" +
                        encodeURIComponent(addr));
  const d = await r.json();
  const res = d && d.results && d.results["1"];
  if (!res) return null;
  return { street: res.street, number: res.number,
           x: parseFloat(res.x), y: parseFloat(res.y) };
}

async function uldkParcel(x, y) {
  const r = await fetchGugik(`https://uldk.gugik.gov.pl/?request=GetParcelByXY&xy=${x},${y},2180&result=id,region`);
  const lines = (await r.text()).trim().split("\n");
  if (lines[0].trim() !== "0" || !lines[1]) return null;
  const p = lines[1].split("|");
  return { id: p[0].trim(), obreb: (p[1] || "").trim() };
}

const _MS_NS = "http://mapserver.gis.umn.edu/mapserver";

async function rcnDeedsNear(x, y, layer, radius = 60) {
  const bbox = `${y - radius},${x - radius},${y + radius},${x + radius}`;
  const url = "https://mapy.geoportal.gov.pl/wss/service/rcn?service=WFS&version=2.0.0" +
              `&request=GetFeature&typeNames=ms:${layer}&count=500&bbox=${bbox}`;
  const doc = new DOMParser().parseFromString(await (await fetchGugik(url)).text(), "text/xml");
  const collection = doc.documentElement;
  if (doc.querySelector("parsererror") || collection?.localName !== "FeatureCollection"
      || collection.namespaceURI !== "http://www.opengis.net/wfs/2.0")
    throw new Error("Invalid GUGiK WFS response");
  const features = doc.getElementsByTagNameNS(_MS_NS, layer);
  const returned = collection.getAttribute("numberReturned");
  const matched = collection.getAttribute("numberMatched");
  if (collection.hasAttribute("next")
      || (returned !== null && (!/^\d+$/.test(returned) || Number(returned) !== features.length))
      || (matched !== null && matched !== "unknown"
          && (!/^\d+$/.test(matched) || Number(matched) !== features.length))
      || features.length >= 500)
    throw new Error("Incomplete GUGiK WFS response");
  const g = (f, n) => { const el = f.getElementsByTagNameNS(_MS_NS, n)[0];
                        return el ? el.textContent.trim() : ""; };
  const out = [];
  for (const f of features) {
    const pfx = layer === "lokale" ? "lok" : "bud";
    const trans = g(f, "tran_rodzaj_trans");
    if (trans && trans !== "wolnyRynek") continue;
    out.push({
      layer,
      date: g(f, "dok_data").slice(0, 10),
      price: parseFloat(g(f, `${pfx}_cena_brutto`)) || parseFloat(g(f, "tran_cena_brutto")) || null,
      area: parseFloat(g(f, `${pfx}_pow_uzyt`)) || null,
      rooms: layer === "lokale" ? g(f, "lok_liczba_izb") : "",
      grunt: layer === "budynki" ? g(f, "nier_pow_gruntu") : "",
      market: g(f, "tran_rodzaj_rynku"),
      addr: g(f, `${pfx}_adres`),
    });
  }
  return out;
}

function addrNr(addrStr) {
  const m = /NR_PORZ:([^;]+)/.exec(addrStr || "");
  return m ? m[1].trim().toLowerCase().replace(/[^0-9a-z/]/g, "") : null;
}

async function runRcnCheck(box, btn) {
  const results = box.querySelector(".pin-results");
  const ulEl = box.querySelector(".pin-ul");
  const nr = box.querySelector(".pin-nr").value.trim();
  const loc = box.dataset.loc;
  results.hidden = false;
  if (!ulEl.value.trim() || !nr) { results.textContent = "Podaj ulicę i numer budynku."; return; }
  btn.disabled = true; btn.textContent = "Sprawdzam…";
  try {
    const geo = await uugResolve(loc, ulEl.value.trim(), nr);
    if (!geo) { results.textContent = "GUGiK nie zna takiego adresu. Sprawdź pisownię."; return; }
    if (geo.street) ulEl.value = geo.street;
    const wantNr = nr.toLowerCase().replace(/[^0-9a-z/]/g, "");
    const nrOk = geo.number && geo.number.toLowerCase().replace(/[^0-9a-z/]/g, "") === wantNr;
    let head = `<b>ul. ${escapeHtml(geo.street || ulEl.value)} ${escapeHtml(nr)}, ${escapeHtml(loc)}</b>`;
    let parcel = null;
    if (nrOk) {
      parcel = await uldkParcel(geo.x, geo.y);
      if (parcel) head += ` · działka ${escapeHtml(parcel.id)}${parcel.obreb ? ` (${escapeHtml(parcel.obreb)})` : ""}`;
    } else {
      head += ` · <em>nie potwierdziliśmy numeru ${escapeHtml(nr)}, wyniki mogą dotyczyć sąsiednich budynków</em>`;
    }
    const links = [];
    if (parcel) {
      links.push(`<a href="https://mapy.geoportal.gov.pl/imap/Imgp_2.html?identifyParcel=${encodeURIComponent(parcel.id)}"
        target="_blank" rel="noopener">Działka i rejestr cen na Geoportalu</a>`);
    }
    links.push(`<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${ulEl.value} ${nr}, ${loc}`)}"
      target="_blank" rel="noopener">Zobacz w Google Maps</a>`);
    head += `<div class="pin-links">${links.join("")}</div>`;
    const [lok, bud] = await Promise.all([
      rcnDeedsNear(geo.x, geo.y, "lokale"), rcnDeedsNear(geo.x, geo.y, "budynki")]);
    let deeds = [...lok, ...bud];
    if (nrOk) deeds = deeds.filter((d) => addrNr(d.addr) === wantNr);
    deeds.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const rows = deeds.map((d) => {
      const bits = [escapeHtml(d.date ? plainDate(d.date) : "bez daty"),
        d.price != null ? `<b>${PLN.format(d.price)} zł</b>` : "cena nieznana",
        d.area != null ? `${escapeHtml(d.area)} m²` : null,
        d.market ? `rynek ${String(d.market).startsWith("p") ? "pierwotny" : "wtórny"}` : null,
        d.layer === "lokale" ? (d.rooms ? `${escapeHtml(d.rooms)} izb` : null)
                             : (d.grunt ? `działka ${escapeHtml(d.grunt)} m²` : null),
      ].filter(Boolean).join(" · ");
      return `<li>${d.layer === "lokale" ? "Lokal" : "Budynek"}: ${bits}</li>`;
    }).join("");
    results.innerHTML = head + (deeds.length
      ? `<ul class="pin-deeds">${rows}</ul>`
      : `<p>Brak aktów notarialnych dla tego ${nrOk ? "budynku" : "miejsca"} w rejestrze cen RCN. Rejestr nie wszędzie jest pełny.</p>`);
  } catch (err) {
    results.textContent = "Nie udało się odczytać pełnych danych GUGiK. Spróbuj ponownie. Brak wyniku nie potwierdza braku transakcji.";
  } finally {
    btn.disabled = false; btn.textContent = "Sprawdź akty";
  }
}

function buildPinCommand(box) {
  const q = (v) => `'${String(v).replace(/'/g, "'\\''")}'`;
  const val = (sel) => { const el = box.querySelector(sel); return el ? el.value.trim() : ""; };
  const parts = ["python -m scraper.rcncheck", q(box.dataset.loc || "?")];
  if (box.dataset.area) parts.push(q(box.dataset.area));
  const ul = val(".pin-ul"), nr = val(".pin-nr");
  if (ul) parts.push("--ulica", q(ul));
  if (nr) parts.push("--nr", q(nr));
  const x = box.querySelector(".pin-x");
  if (x && x.value.trim()) parts.push(x.dataset.flag, q(x.value.trim()));
  if (box.dataset.type === "house") parts.push("--typ", "house");
  else if (box.dataset.rooms) parts.push("--pokoje", q(box.dataset.rooms));
  parts.push("--pin", q(box.dataset.url));
  return parts.join(" ");
}

async function copyPinCommand(button) {
  const command = buildPinCommand(button.closest(".pin-form"));
  try {
    await navigator.clipboard.writeText(command);
    button.textContent = "Skopiowano";
  } catch (error) {
    window.prompt("Skopiuj komendę:", command);
  }
  setTimeout(() => { button.textContent = "Kopiuj komendę"; }, 2500);
}

function handlePinClick(event) {
  const check = event.target.closest(".pin-check");
  if (check) { runRcnCheck(check.closest(".pin-form"), check); return true; }
  const copy = event.target.closest(".pin-copy");
  if (copy) { copyPinCommand(copy); return true; }
  return false;
}
