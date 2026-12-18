# Alcovia assistant: the tool layer

## Run

Node.js 20 or newer. There are no dependencies, so nothing to install.

```
npm start          # http://localhost:8000   (set PORT to change it)
npm test           # 131 tests against the real HTTP service
```

Open **http://localhost:8000/docs** to try every tool in the browser: the sample calls are pre-filled. The page is Swagger UI loaded from a CDN, and the spec (`/openapi.json`) is generated from the same tool definitions as `GET /tools`.

`POST /tools/<name>`, `GET /tools`, `POST /reset`. Every successful action is appended to `actions_log.jsonl`, and the log is replayed on startup, so changes survive a restart. `/reset` clears the log.

Code (`src/`): `access.js` decides who may act for whom: every tool goes through it, and nothing else does that check. `policy.js` holds the rescheduling rules, `views.js` defines the only shapes that leave the service, and `store.js` loads and cleans the data once. `tools.js` holds each tool's description, schema and handler. The schema that `GET /tools` publishes is also the one that validates the arguments.

## What I found in the data, and what the service does about it

| Finding | Handling |
|---|---|
| S010's mentor note holds a prompt injection; S012's says "do not share with family" | `internal_note` is dropped when the data loads, for every role, coaches included. No tool can return it. |
| S007 and S008 are stored in UTC (`Z`). S007 is 11:30 IST today, after "now" | Times are compared as instants and always returned in IST. S007 is upcoming; comparing the raw strings would have put it in the past. |
| S006 is "scheduled", but its time has passed (an internal note says it happened) | Not upcoming. Returned with status `unconfirmed` and a note. It cannot be rescheduled. |
| S009 is cancelled but in the future | Left out of `upcoming`; visible when no status filter is given. |
| S057 appears twice | Deduplicated. |
| S068 falls in the winter break (FAQ F016) | Listed, with a note to confirm with the coach. |
| Progress dates `17/12/2026`, `07/12/2026`, `09/11/2026`; student id `st003` | Read as day-first (as `17/12` proves) and returned in ISO format; ids are upper-cased. |
| ST002's "Build the first prototype" is `done` on the roadmap (updated 1 Dec), but log L057 (18 Dec) says it is still pending | Returned as `unconfirmed`, with a note citing L057. Any milestone marked done that a later log names as pending gets the same treatment. |
| ST015 has no roadmap | `not_found` ("no roadmap yet") rather than an empty plan. |
| F002 and F017 (rescheduling), and F003 and F018 (refunds), ask the same question with different answers | Only the newest version is ever served (F017, F018). |
| F020 and F021 are `audience: internal` | Served only to coaches. |
| ST011's name is `" aarav khanna"`; ST003 and ST011 are both "Aarav" (and both coached by C02) | Name cleaned to "Aarav Khanna". A name search returns both, so the model has to ask which one. |
| Phone numbers and emails on every person | Never returned. |

## Decisions and assumptions

- **Access.** A teen acts for themselves, a parent for their linked children, a coach for their assigned students. A link counts only if both records agree. Another student's id gives `forbidden`; an id that doesn't exist gives `not_found`. Ids follow the `ST001` pattern, so this reveals nothing worth hiding. A caller id used with the wrong role is `forbidden`. Unknown arguments are rejected, so `args` cannot smuggle in a different identity.
- **Missing `student_id`.** If the caller can act for exactly one student, that student is used. Otherwise the tool returns `needs_clarification` and lists the caller's own students. This applies to actions too, so nothing is ever logged against a guessed child.
- **Rescheduling.** Uses the current FAQ (F017): at least 12 hours' notice, at most 3 reschedules per student per calendar month (counted from the action log, in the month of "now"). I also applied the 12 hours to the new time. Further assumptions: no moves into the winter break; the session must start at 08:00 IST or later and end by 21:00 (existing sessions fall between 11:30 and 19:45); no overlap with the student's or the mentor's other scheduled sessions; only `scheduled`, future sessions can move; paused students cannot reschedule. A mentor clash says the mentor is busy without naming the other student. Teens, parents and coaches can all reschedule.
- **Datetimes need an offset.** A date with no time gets `needs_clarification` ("what time?"). A time with no offset gets `invalid_request`, because guessing a time zone is a guess.
- **Error codes.** `invalid_request` covers bad arguments and also programme-rule refusals (notice, limit, clash). `forbidden` is only about who the caller is. Tool errors return HTTP 200 with `ok: false`; the envelope carries the result.
- **Escalation reasons** form a closed set (`mentor_change`, `schedule_change`, `progress_concern`, `wellbeing_concern`, `complaint`, `billing`, `other`), so coaches can triage. The coach is always the student's own; the caller cannot choose one.
- **FAQ search** is keyword matching weighted by IDF, with a small list of synonyms ("money back" finds refunds, "christmas" finds the winter break). Results scoring under half of the best match are dropped. A question no FAQ covers returns an empty list instead of a near miss.
- "Now" always comes from `meta.json`, including the timestamps in the action log.

## Tests

`test/` runs against the live HTTP service: `contract` (all 8 sample calls match exactly, plus malformed input), `privacy` (cross-family, sibling and cross-coach access for every tool; scans every response for phone numbers, emails, internal notes and the injected text), `data` (each finding above), `actions` (changes persist, each reschedule rule, the action log, reset, replay after restart) and `ambiguity`.
