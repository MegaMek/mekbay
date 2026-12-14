# MUL2 Unique snapshot

`unique-mul2.json` records the official Unique roster by faction slug and
era slug. Each array contains sorted MUL2 unit IDs. An empty array records
a published empty list. A missing key can mean the site offered no Unique
filter. Neither produces a badge.

## Refreshing the snapshot

Run `npm run scrape:unique` in the separate NEWMUL project when a new
snapshot is needed. After it completes, replace `scripts/config/unique-mul2.json`
with NEWMUL's `scraped/unique.json` and review the diff. Run `npm run test:availability`
in MekBay. The next `npm run gen-assets` embeds the updated tags in
`mul-availability.json` and the unit archive.

Deployment reads this file locally. It only keeps tags that still match the
live unit, faction and era. A warning counts stale tags for review. A tag
never grants availability or changes a RAT weight.

The current and RAT modes use these tags. The legacy mode reads the original
era-level Unique category from `public/online-assets/static/legacy-mul.json`.
