# Price-drop radar

A job can ask to hear only about the price news that matters to it: drops of listings its owner
watches or that score well, drops of a certain size, and homes that come back on the market.

This replaces section 2 of the plan in `next-features.md` (branch `feat/next-plans`), which was
written before the upstream sync to 32.3.1. What was built, and where it differs from that plan:

| Plan | Now |
|---|---|
| Fix the currency of price-change notifications | Already fixed upstream: the currency is on the listing |
| `jobs.radar_config`, NULL = today's behaviour | As planned (migration 67, both databases) |
| Filter in `notifyPriceChanges` | `lib/services/listings/priceRadar.js`. Rises are never radar news |
| `minDropPct: number` | Nullable: empty falls back to the job's, then the instance's, price-change threshold |
| Watched or minimum score | Either one is enough. With neither set, drops of every listing count |
| Prices come from the background price check | Not enough: no Danish provider could be re-read. They now compare the price the search shows on every run (`priceTracking.fromSearch`), and BoligPortal can also be re-read by the background check |
| Back on the market | A stored advert that is listed again, or a new advert for a home the job knew. Gone for at least one day, else it is a wrong alive check being corrected. Kept in `listing_market_return` |

## Rules worth knowing

- `radar_config` is `{ watched, minScore, minDropPct, backOnMarket }`, cleaned by
  `lib/utils/radarConfig.js`. The form has its own copy of the bounds; `test/ui/radarConfig.test.js`
  keeps the two in step.
- Back on the market has its own switch and does not need the listing to be watched or to score well.
- A home under a new advert is only called "back" when its earlier adverts are all gone, and never
  when the block has several homes the two could be mistaken for (`marketReturnService.js`).
- The first price of a listing goes into `listing_price_history` as `source = 'baseline'` with the
  first change, so the history starts at the price the listing was found at.

## Open

- **How each Danish portal says an advert is gone.** Lejebolig answers 404, BoligPortal 404 or a
  redirect to the search (asked with the browser, node gets 403), Danica's and Boligsiden's lists of what is still offered answer for them.
  BoligPortal's robots.txt forbids crawling without written permission and Boligsiden's API
  disallows every path; the maintainer decided to check there all the same (2026-12-29).
- A Boligsiden listing stored with a link to the agent's page cannot be checked and stays online.
- The retention setting deletes offline listings nobody watches (after 14 days by default). A home
  that stays away longer is announced as new, unless it is on a watch list.
