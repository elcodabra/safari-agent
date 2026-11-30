# Roadmap: universal filling, shared recipe memory, cloud tier

## Goals
* Stop writing per-widget code. New sites should become test cases and data, not code.
* Free tier: on-device model only, as good as possible.
* Paid tier: a cloud model plans hard multi-step tasks.
* Every user's successful runs improve the service for everyone (anonymized).

## 1. Universal fill (one strategy ladder for every field)
The model decides only *what* goes into a field (field → profile key or answer). One function decides *how* to fill it and checks the result:
1. set the value directly, read it back;
2. type it like a keyboard (key events), read it back;
3. click the field and pick a newly appeared element whose text matches (covers selects, comboboxes, autocomplete, calendars, custom lists, month paging);
4. ask the user.

The strategy that worked is recorded per field as `{role, label, widget, strategy}`. The submit guard and the review step stay local and always on.

## 2. Recipes (memory of successful runs)
A recipe is **declarative data, never code**. App Store rule 2.5.2 forbids downloading executable code, and data cannot run anything.
```
{ host, formFingerprint, version,
  steps: [ {match: {label, kind, nameAttr}, role: "email", strategy: "type"},
           {match: {label: "Visit date"}, role: "date", strategy: "pick", nav: "next"} ],
  stats: {ok, fail, edited, lastSeen} }
```
* **Values are never stored.** Only roles (`email`, `firstName`, `askedAnswer`). Free-text answers to `ask_user` are never uploaded.
* `formFingerprint` is a hash of the form skeleton (field kinds, label words, order), so a changed site makes the recipe miss and the agent falls back to the model.
* The best signal is user corrections. A review confirmed without edits counts as success. A field the user edited during review marks that mapping as wrong.
* Phase A: local recipes only, in the same format as the shared ones.

## 3. Shared recipe base (opt-in)
* Upload only the recipe skeleton. No page text, no URL query, numeric or ID path segments removed, no values.
* **Poisoning protection:**
  * a recipe is a hint, and the local agent still checks every step;
  * no navigation to other domains;
  * a submit is never part of a recipe;
  * a recipe is served to others only after N independent successes from different installs (N≥3, which is also k-anonymity);
  * failures and edits lower its score, and old recipes decay.
* Anonymous install token, rate limits, no accounts needed for the free tier.
* Opt-in during onboarding, plus an App Store privacy label and a privacy policy (GDPR: no personal data is sent, still say so explicitly).
* Free users **read** shared recipes too. That is the biggest quality boost for the free tier.

## 4. Test corpus
* Saved copies of real public forms (30–50 to start): booking, registration, multi-step, comboboxes, calendars, conditional fields.
* `run.mjs corpus` runs them on the Mac with the same model, reports the pass rate and groups failures by cause (widget not filled, wrong mapping, stuck, model timeout).
* Shared failures go back into the corpus, but only as the form skeleton (labels, kinds, options), never page text. That is enough to reproduce a fill failure.

## 5. Cloud model (paid)
* The cloud model gets the page snapshot with profile values replaced by keys (`{email}`), so it never sees personal data. It returns a plan or a recipe; the device fills in the values and executes.
* Cloud-made recipes that end in a confirmed success go into the shared base the same way, so paid usage also improves the free tier.

## Order
| Phase | Work | Outcome |
|---|---|---|
| 1 | Universal fill + local recipes + corpus (start with ~10 real forms) | pass rate on the corpus as the main metric |
| 2 | Backend: read-only shared recipes seeded by us | free tier gets known sites "for free" |
| 3 | Opt-in uploads with quorum, scoring and decay | crowdsourced growth |
| 4 | Cloud planner (paid) | hard multi-step tasks |

## Ideas taken from browser-use / browser-harness (2026-11-28)
What they do: agents drive the user's Chrome over CDP and write their own Python helpers. After each task a second agent extracts a reusable "skill" (URL pattern + recipe + steps saved). Skills are shared across all users, rated by other agents with a written reason, edited, merged and retired.

Take:
* **Recipe extraction after a run.** They ask "what would you need to know to solve this in 1-3 calls?" Free tier: record the recipe deterministically from the steps that worked. Paid tier: the cloud model also writes a short `notes` field ("type the city, wait for the suggestion list, click the first item"). On-device and cloud planners get notes as a hint.
* **Feedback with a reason, not just +1/-1.** A failed recipe step is uploaded with its cause (`field not found`, `value rejected`, `user edited`). The cause is used to fix the recipe automatically: drop or replace the step, then bump the version. Retire at score < -3. Merge near-duplicates (same host + fingerprint).
* **PII gate before upload.** Deterministic checks on the device (no values, no emails, phones, digits longer than 4, tokens, URL query), plus a server-side check. In the paid tier the server can also run an LLM check, as they do.
* **Interaction skills as a checklist for the universal fill ladder.** Dropdown types: native select, custom overlay, searchable combobox, virtualized list. Re-measure after opening, because options appear late. Also: shadow DOM, iframes (same-origin only for an extension), dialogs, scrolling into view, file uploads (cannot be automated in Safari, so ask the user).
* **"Learn once, reuse forever" as the product promise.** Popular sites get recipes within days, and free users benefit most.

Do not take:
* Agents writing and running their own code. That is not allowed on iOS (App Store 2.5.2), and on-device it is unsafe. Recipes stay data.
* HTTP-level skills (replaying the site's API calls). That bypasses the visible form, the review step and the submit guard, and makes leaking personal data more likely.
* CDP or a desktop daemon. A Safari extension on iOS only has content scripts.
* "One python tool" instead of actions. That fits large models; the ~3B on-device model needs a small fixed action set.

## Server-side explorer: agent code runs on the server, the device gets data (2026-11-28)
An agent that writes and runs its own code is fine **on the server**. The rule is about the app: the device must not download and run code. So the server compiles code into data.

* **Explorer (server):** a large model drives a real browser (Playwright) in an isolated sandbox (e.g. a Firecracker microVM, no secrets, limited network). It may write its own helpers, like browser-harness. It walks a public site up to the review step and never submits.
* **Output:** a recipe as data, built only from primitives the device already has (`type`, `pick`, `click`, `waitFor`, `pageMonth`...), plus a test case for the corpus.
* **Device:** a fixed interpreter of those primitives. It never runs downloaded code. It still checks every step and keeps the review step and the submit guard.
* **Missing primitive:** if the explorer needs something the device cannot do (e.g. drag, a virtualized list), it records "missing primitive X". That becomes our backlog item and ships in an app update. This is the "agent writes the missing helper" idea, with a release gate.
* **Freshness:** the server re-runs known recipes on a schedule, because sites change. Broken ones get fixed or retired before users hit them. The same runs keep the test corpus up to date.
* **Who triggers it:**
  * we seed popular sites;
  * a device that failed sends the URL plus the anonymized form skeleton;
  * in the paid tier, the user's own task triggers it right away.

Limits:
* Pages behind a login are not reachable from the server. For those it gets only the anonymized skeleton, or, in the paid tier and with consent, a snapshot with profile values masked.
* Bot protection and CAPTCHAs block cloud browsers more often than a real phone.
* The server may see a different page version (locale, A/B test). The fingerprint check on the device catches that, and the agent falls back to the on-device model.
* Personal data never goes to the server. The server learns how to fill the form, and the device fills it.

## Open questions
* Backend: Vercel Functions + Postgres (Neon) are enough for recipes; pick when phase 2 starts.
* Is N=3 for publishing right? Low-traffic sites may never get there. Option: show unverified recipes with a lower weight.
* Logged-in pages (account settings): upload recipes only, never skeletons of pages that need login.

### 3a. Shared recipes: local side (implemented)
* Code: `Extension/Resources/recipes-share.js` (`RecipesShare` global / CommonJS). Tests: `node harness/test-recipes-share.mjs`.
* Format: `docs/shared-recipe.schema.json` (v1). Only host, sanitized path, form fingerprint and per-step `{label, kind, name}`, `role`, `strategy`. Stats, values and unknown keys are dropped.
* PII gate (`toShared`): rejects the whole recipe if any label or name attr looks like an email, phone, card/IBAN, 4+ digits, URL, free text (>5 words or >40 chars), or a personal name (2+ capitalized words without field vocabulary); also rejects values, submit strategies, unknown roles, IP hosts.
* Quorum (`mergeQuorum`): groups identical canonical skeletons, needs >=3 distinct installs (cannot be lowered), fail = -2, edited = -1, 90-day half-life decay; non-positive score is dropped.
* `acceptIncoming(recipe, host)`: client re-validates downloaded recipes (same host, v1, support >= 3, passes the gate).
* Hook still needed in content.js: after `saveRecipe`, call `RecipesShare.toShared(record, { path: location.pathname })` and queue the result if opt-in is on. In `loadRecipe`, fall back to an accepted shared recipe. `recipes-share.js` must be added to the manifest content_scripts before content.js.

## 6. Chat tab (2026-11-30, first version implemented)
* Code: `App/ChatView.swift`, a new "Chat" tab next to Home. It runs on the on-device model only, so calendar events and history never leave the iPhone.
* Tools: `getCalendarEvents` (only the calendars checked in Settings → Calendars), `findFreeSlot` (the YES/NO verdict for "can I fit N minutes on <day> <part>" is computed in code), `getHoplaHistory` (sessions from the App Group).
* What the small model gets wrong, and the fix: it mixes up weekdays, so code resolves "friday"/"пятница" and adds date hints. It can't do time arithmetic, so free gaps come with their minutes. It lists and translates event titles in Russian, so when the answer has an events card only the first paragraph is kept.
* Mac smoke test with stub events (scratch harness, not in the repo): 5/5 factual answers correct in EN and RU after the fixes; the RU summary text is still weak.
* Act from the thread (implemented): tool `proposeWebTask(site, goal)` only prepares a task. The card shows the host and goal, and **Start in Safari** writes a pending task and opens Safari (same path as New task). The site comes from History when it matches ("lu.ma", or "last"), otherwise it becomes https://<host>. The model drops constraints from goals, so the goal is the user's own words unless they asked to repeat a past task. Mac smoke test: 4/4 action requests proposed, 0 of 2 schedule/history questions turned into actions.
* Next: event cards from pages the user already used (needs a page re-read: the server-side explorer or a recipe hit), cloud fallback with calendar titles stripped (only busy intervals).

## 7. Bring your own MCP servers (planned)
Goal: let the user connect their own tools (Notion, Todoist, a company HR portal, a home server) so Hopla can use them in Chat and as a source or target of form data.
* **Connect:** Settings → Connections → Add MCP server. Enter a URL (remote MCP over Streamable HTTP), and sign in with OAuth 2.1 (PKCE) or paste a token. Tokens go in the Keychain. Local stdio servers are only for the Mac version.
* **Tools list:** after connecting, show every tool the server exposes with a toggle, grouped as Read / Write. Write tools are off by default.
* **Per-call consent:** any write tool call shows a confirm card with the exact arguments ("Add task 'Agentes con LLM, Fri 16:00' to Todoist"), the same rule as "you press Submit". Read calls can be set to "always allow" per tool.
* **Privacy line:** the on-device model decides which tool to call. The MCP server only receives that tool's arguments. Profile values go into arguments only when the user confirms, and the card shows them. No page text or calendar data is sent unless it is in the arguments.
* **Use in Chat:** tool results appear as cards in the thread (e.g. "3 open tasks for Friday"). Calendar questions can combine EventKit with an MCP calendar (e.g. a work Google calendar not on the phone).
* **Use in forms:** an MCP tool can be a profile source ("company VAT ID from the HR server"), shown in the ask-user sheet as "Fill from <server>".
* **Limits:** at most 5 servers, 30 s per call, and responses are truncated to the model context. A server that fails 3 times is paused with a banner.
* **Implementation sketch:** a small MCP client in Swift (JSON-RPC over HTTP + SSE), with `tools/list` mapped to FoundationModels `Tool` wrappers created at runtime (argument schema → `DynamicGenerationSchema`). The on-device context is small, so only the enabled tools of at most 2 servers go into a session, picked by keyword match on the question.
* **Open questions:** App Store review of user-supplied endpoints, whether to offer a curated directory, and whether the cloud model may see MCP results.

## 8. Flow recipes (planned, after the hackathon)
Today a recipe stores only field roles (which profile key goes into which field). Navigation (press search, pick a ticket, close a calendar) is decided anew every run, by generic rules or the model, which is why real sites like aviasales are flaky.
- Record the successful step sequence per host and page skeleton: "route field <- goal.from", "date button <- goal.date", "press Search", "card with lowest price". Values are stored as roles (goal.from, goal.date, profile.email), never as data.
- Human steps count: when the agent hands over ("Your turn") and the person does a step, the extension records that click/fill and adds it to the recipe after Continue.
- Replay: the next run follows the recipe with no model calls, verifies each step (page changed, field reads back), and falls back to the agent loop on the first mismatch.
- Sharing: same PII gate and quorum as field recipes.
