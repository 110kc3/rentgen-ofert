# Privacy — Rentgen ofert extension

- **What it reads:** the address of the current tab, on Otodom, OLX, Gratka, Morizon
  and nieruchomosci-online pages only, plus the current tab's address when you click
  the toolbar icon.
- **What it sends:** nothing about you or the page. It works out the portal's ad
  number on your device, then downloads public files from
  `https://110kc3.github.io/rentgen-ofert/lookup/`: the manifest and the one shard
  that would contain that number. GitHub, which hosts the files, receives an ordinary
  file request (your IP address and which shard was requested), as for any website.
- **What it stores:** in the page's session storage, the ads whose panel you closed.
  This is cleared when the tab is closed. There are no accounts, cookies, analytics
  or tracking.
- **Toolbar button:** opens the public `sprawdz.html` page with the current
  address in the link. That page also computes the ad number locally.
- **Sharing:** no data is sold or shared. The extension contains no remote code.

Contact: issues at https://github.com/110kc3/rentgen-ofert.
