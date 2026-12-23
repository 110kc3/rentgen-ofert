# History file format

`site/data/<region>/history.json.gz` is private pipeline state on the
`data-<region>` branch. `scraper/history.py` is its only reader and writer. In
memory, every record keeps a plain `observations` list. Only the file differs.

## Schema 2 (written since December 23, 2026)

```json
{"schema": 2,
 "days": ["2026-06-01", "2026-06-04"],
 "records": [{"type": "flat",
              "observed": {"offers": [{"price": 1, "url": "a", "source": "olx"}],
                           "runs": [[0, 2, [0]]]}}]}
```

- `days` lists every observation date in the file, in order.
- `observed.offers` lists the different observations of a record without their date.
- Each run is `[first day number, day count, offer positions]`. The same offers in
  the same order on successive listed days share one run. Regions on the 72-hour
  rotation therefore also get long runs.
- A record with an observation without a text date keeps its plain `observations`.
- Every field, value type and the observation order survive a round trip.

Schema 1 is the older plain list of records. `history.load` reads both.

## Proof on the published data (December 23, 2026)

Copies of the real branches were packed, loaded with `history.load` and compared
record by record with the source, including observation order. No branch was written.

| Branch | Records | Observations | Schema 1 bytes | Schema 2 bytes |
|---|---:|---:|---:|---:|
| data-slaskie | 91,289 | 7,805,737 | 70,144,133 | 35,766,287 |
| data-opolskie | 8,127 | 182,540 | 2,865,857 | 2,040,881 |
| data-malopolskie | 57,533 | 315,768 | 15,171,022 | 14,103,391 |
| data-dolnoslaskie | 47,043 | 119,232 | 5,898,989 | 5,551,096 |
| data (August, legacy) | 47,678 | 1,289,493 | 26,375,470 | 20,412,273 |

The same Śląskie file cut at November 23 packs to 33,640,977 bytes. Growth is
thus about 0.07 MB a day, compared with about 0.29 MB before. The validator warns
when the file reaches 85 MB, because GitHub rejects files above 100 MB.

## Rollback

Code from before this change cannot read schema 2. It stops with an error before
it publishes, so the branch keeps its data. Before reverting the code:

1. Set the repository variable `RENTGEN_HISTORY_SCHEMA` to `1`.
2. Let one update of each enabled region finish. It writes the older list.
3. Revert the code. Delete the variable when schema 2 is wanted again.
