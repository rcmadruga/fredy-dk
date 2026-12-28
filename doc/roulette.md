# 🎰 Roulette

The roulette shows you one listing at a time and asks a single question: is it worth exploring? From
the answers Fredy learns what each of you looks for and **suggests** changes to the score, to the
limits of a job, or to its places. Nothing changes until somebody accepts a suggestion.

## Rating

Open **Roulette** in the navigation.

| Do this              | With a mouse            | Keyboard           | Phone       |
| -------------------- | ----------------------- | ------------------ | ----------- |
| Not interested       | The left button         | <kbd>←</kbd>       | Swipe left  |
| Worth exploring      | The right button        | <kbd>→</kbd>       | Swipe right |
| Say why              | The chips below         | <kbd>1</kbd> to <kbd>9</kbd> | Tap |
| Skip for now         | Skip                    | <kbd>↓</kbd>       | Tap         |
| Take the last one back | Undo                  | <kbd>Backspace</kbd> | Tap       |

"Worth exploring" also puts the listing on your watchlist. A reason and a note are optional, but "Not
interested" without a reason teaches Fredy very little.

A job shared with somebody is rated by each of you separately. Each person has their own score, the
**household score** is the mean of them, and what the other one already rated comes first. Listings you
answered differently, or score more than 25 points apart, are collected under **Disagreements**.

## Suggestions

| What Fredy sees | What it may suggest | For whom |
| --- | --- | --- |
| The same reason on several listings | A stricter target or more weight in the score | Only you |
| At least 20 ratings by you | Other weights for the score groups | Only you |
| Several listings past a limit that were worth exploring | A wider max price, min size or commute | The whole job |
| Several "too expensive", "too small" or "too far" inside a limit | A tighter one | The whole job |
| Several "bad area" in one place | Leaving that place out | The whole job |

Each one says what would change and which ratings it rests on. A suggestion for the whole job may be
accepted by **anyone who shares the job**. A dismissed one only returns once there is twice the
evidence, and one whose limit was changed in the meantime is not applied.

## Exploration margin

Filters are guesses. With an exploration margin (job form) a job also keeps listings that miss its max
price or min size by up to 25 %, or lie up to 5 km outside the drawn area. About one card in five comes from
there, with a badge saying what it misses. That is how Fredy finds out that a limit is too tight.

These listings never notify you, and the overview and the map hide them until you turn on **Include
listings outside the filters**. Each one costs the portal a detail request, so the margin is off by
default.

## A local LLM (optional)

Everything above works without one. With an [Ollama](https://ollama.com) server on your own network, set up
under **Administration → Execution → Local LLM**, Fredy also reads your notes, suggests a new reason when
the same thing keeps coming up, and drafts jobs from what you liked. A drafted job is created switched off.

The server gets the title, description and postcode of listings, your notes, and the names and limits of
your jobs. It never gets search addresses, user names or notification channels. What it answers is checked
and only ever becomes a suggestion.

## For assistants

The MCP server has two read-only tools: `get_listing_feedback` and `list_agent_proposals`. Accepting a
suggestion stays in the web UI.
