# Ledger: Roulette

Status per step. Updated after every step, before anything else. The plan is `roulette.md`;
§0 is the scope, §7 the steps.

## Phase A: rating

- [x] 1 Ledger created
- [x] 2 `listing_feedback`, storage with snapshots
- [x] 3 `nextCard.js` (in-filter), router
- [x] 4 Roulette page
- [x] 5 Disagreements list

## Phase B: learning

- [x] 6 `score_preferences`, `agent_proposals`
- [x] 7 Rules learner
- [x] 8 Regression learner
- [x] 9 Per-person overlays in scoring; household score
- [x] 10 Suggestions inbox, accept and dismiss

## Phase C: exploration

- [x] 11 Explore margin in the spec filter; no notification; hidden by default
- [x] 12 Exploration cards; exploration learner
- [x] 13 Job form setting

## Phase D: local LLM (optional)

- [x] 14 Settings, Ollama client, health check
- [x] 15 Notes into reasons and tags
- [x] 16 Job drafts

## Close

- [x] 17 MCP, docs, acceptance

## Notes

- Built 2026-12-27 on 32.3.1, all steps together. What differs from the first plan is in `roulette.md`, "As built".
- Migration 67, the PostgreSQL baseline lists the same columns. The price-drop radar (#29) also took 67: whichever
  merges second renumbers.
- The local LLM was only tested against a stand-in server, never a real Ollama.
