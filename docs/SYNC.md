# Sync of saved offers between devices

Saved offers live in the browser (`localStorage`). Sync is optional and needs no account.
The buyer creates a secret link on one device and opens it on another. Both devices then
use the same list.

## Privacy

- The link is `zapisane.html#sync=<256-bit secret>`. A browser does not send the part after
  `#` to a server.
- The browser derives three independent values from the secret (HKDF-SHA256): a list ID, an
  access token and an AES-GCM key. The server gets the ID and the token, never the secret or
  the key. It stores the token only as a SHA-256 hash.
- The server stores encrypted data. It cannot read offers, notes or searches. Cloudflare
  still handles the network connection, so it processes the IP address and the request time.
- **The link is the password.** A person with the link can read, change and delete the list.
  A lost link cannot be recovered when no connected device remains.
- KW data is never part of a saved offer, so it is never synchronized.

## Merge rules

`site/sync.js` compares three copies: the last common copy, this device and the server.

| Situation | Result |
|---|---|
| Different fields changed | Both changes stay |
| The same field changed on both | The device that synchronizes last wins |
| Removed on one, unchanged on the other | Removed |
| Removed on one, edited on the other | The edited offer stays |
| Seen keys of a saved search | Combined, at most 6,000 |
| First connection of a device with its own list | Both lists are combined |

A write names the version that it replaces. The server refuses a stale write (409). The
client then merges again. Errors never clear the local list.

## Service

`sync/worker.mjs` is a Cloudflare Worker with one SQLite Durable Object for each list. The
`seo` project also uses a Worker, but with KV. KV is not used here: it can return old data for
60 seconds or more, and the free plan gives 1,000 writes a day. Durable Objects are strongly
consistent, and the free plan gives 100,000 requests and 100,000 written rows a day and 5 GB
([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), read
December 29, 2026). Above a free limit, sync stops until 00:00 UTC. Local lists still work.

Limits: about 1.5 million characters for each list, and 60 requests a minute for each IP
address. A list that no device uses for a year is deleted.

| Request to `/v1/lists/<id>` | Result |
|---|---|
| `GET` | 200 with `version` and `data` |
| `PUT` with `base` and `data` | 200, or 409 with the current copy; `base: 0` creates |
| `DELETE` | 204 |
| Unknown list or wrong token | 404, the same answer for both |

## Deployment

The service is deployed by hand from the Pi. GitHub has no Cloudflare deploy token, and no other
repository takes part. The website deployment does not deploy the service. The service changes rarely.

Log in once. The command shows a link and a code to approve in any browser:

```bash
cd /home/borg/repos/rentgen-ofert/sync && npx wrangler@4.177.0 login --device --scopes account:read user:read workers_scripts:write
```

Deploy after a change in `sync/`:

```bash
cd /home/borg/repos/rentgen-ofert && node --test tests/sync_client.cjs && cd sync && npx wrangler@4.177.0 deploy
```

Wrangler keeps the login in `~/.config/.wrangler`, outside the repository. To remove it, run
`npx wrangler@4.177.0 logout`.

Local run:

```bash
cd sync
npx wrangler@4.177.0 dev --port 8941 --var ALLOWED_ORIGINS:http://localhost:8000
```

Tests: `node --test tests/sync_client.cjs`.
