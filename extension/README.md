# Rentgen ofert — browser extension

On a tracked ad page from Otodom, OLX, Gratka, Morizon or nieruchomosci-online,
a small panel shows one sentence: time on the market, recorded price cuts and
relistings. It adds a hint when there is room to negotiate, plus the first recorded
price and its date, and a button to the full history and negotiation arguments.
The toolbar icon shows a green ✓ on tracked ads and a grey – on ads that aren't
tracked (another region, or not collected). Those ads get no panel, so browsing
outside the covered regions stays quiet. Search result pages show nothing.
Clicking the toolbar icon opens
[`sprawdz.html`](https://110kc3.github.io/rentgen-ofert/sprawdz.html) for the
current tab.

It targets Chromium browsers (Chrome, Edge, Brave, Opera) and Firefox, including
Firefox for Android, from one Manifest V3 folder. It is not in a store yet. On
narrow screens the panel spans the bottom of the screen with a large close button
and a full-width link.

On phones, Firefox for Android is the browser that runs it: Chrome for Android has
no extensions, and Safari on iPhone needs a separate app built in Xcode. Orion on
iPhone can install Firefox add-ons, but nobody has tried it with this one.

## Install (developer mode)

1. Download the repository (or `dist/rentgen-ofert-extension-<version>.zip`,
   unzipped).
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**
   and select the `extension/` folder.
3. Open an ad, e.g. one from Otodom. The panel appears in the bottom-right corner.
   **×** hides it for that ad until the tab is closed.

## Install on Firefox (desktop and Android)

Firefox only installs signed add-ons, so this needs the zip from
`python -m scripts.package_extension` submitted to
[addons.mozilla.org](https://addons.mozilla.org/developers/) (owner action; free).
A listed add-on can be installed from the Firefox for Android add-on catalogue.
For a desktop test without signing, open `about:debugging#/runtime/this-firefox`,
choose **Load Temporary Add-on** and pick `extension/manifest.json`.

In Firefox, Manifest V3 site access can be optional. If no panel appears on an
ad, open the add-on's settings and allow it on the portals.

Firefox has no service worker for extensions. It loads `background.scripts`
(`lookup.js`, then `background.js`), while Chrome uses `service_worker`, which
imports `lookup.js` itself. Toolbar badge calls are skipped where a browser does
not support them; on Android the add-on is listed in the menu instead of a toolbar.
The packager rejects a manifest without the Firefox background list, the gecko id
or the `data_collection_permissions` declaration that addons.mozilla.org requires.

## How it works

`content.js` runs on the five portals. When the URL changes, including in-page
navigation, it computes the ad key with `lookup.js`. Only on ad pages does it ask
`background.js`, which downloads the public index from
`https://110kc3.github.io/rentgen-ofert/lookup/` (the manifest is cached for 30
minutes, then one shard). The panel lives in a closed shadow root so the portal's
CSS cannot change it. The format is described in [docs/LOOKUP.md](../docs/LOOKUP.md).

`extension/lookup.js` is a byte copy of `site/lookup.js`. After changing the site
client, copy it again. Tests and the packager reject a mismatch.

## Permissions

- `activeTab`: lets the toolbar button read the current tab's URL when clicked.
- Host access to `110kc3.github.io/rentgen-ofert/*`: lets it download the index.
- Content scripts on the five portals: let it read the ad URL and show the panel.

Nothing else: no storage, no analytics and no remote code. See [PRIVACY.md](PRIVACY.md).

## Package and release

```bash
python -m scripts.render_icons        # only when the icon design changes
python -m scripts.package_extension   # verifies files and writes dist/*.zip
```

Bump `version` in `manifest.json` for every functional change: patch for fixes,
minor for new behaviour. Then record the change below. Store submission is an owner
decision. The store listing must reuse the privacy statement and permission reasons
above.

## Changelog

- **0.3.0 (2026-12-14)**: Firefox and Firefox for Android support from the same
  folder, and a full-width, larger-touch panel on narrow screens.

- **0.2.0 (2026-12-14)**: panel only on tracked ads, a toolbar badge (✓ / –)
  instead of the "not tracked" panel, a one-sentence headline, and the first
  recorded price with its date.
- **0.1.0 (2026-12-13)**: first version, with the ad panel, the "not tracked"
  panel, the toolbar lookup and in-page navigation support.
