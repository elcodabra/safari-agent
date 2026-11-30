# Hopla: hybrid AI browser agent for Safari on iPhone

A Safari Web Extension for iOS. You give it a task in plain language and it carries the task out in the current tab.
Every next action is chosen by the **on-device Apple Foundation Model** (`FoundationModels`, iOS 26+). When the
on-device model is unavailable or fails a step, the same `LanguageModelSession` runs **Gemini through Firebase AI Logic**
(iOS 27+, see [Hybrid inference](#hybrid-inference-firebase-ai-logic)). Settings: Automatic / On device only / Cloud.
The agent never submits a form: you confirm every value and press Submit yourself.

License: Apache-2.0. Built for #BuildHybridAI 2026 (`docs/hackathon-spec.md`, `docs/devpost.md`, `docs/video-script.md`). Verified: Gemini via Firebase AI Logic answered on iPhone 17 Pro Max / iOS 27.2.1 (httpbin, Cloud mode, PASS, 2026-11-30). iPhone regression after the hybrid change (Automatic mode): 14/14 live sites PASS (2026-11-30).

## Hybrid inference (Firebase AI Logic)
- `Extension/Hybrid.swift`:
  - `primary()` picks `device` or `cloud`;
  - `session(engine, instructions:)` returns `LanguageModelSession(instructions:)` (on device) or `LanguageModelSession(model: FirebaseAI.firebaseAI(backend: .vertexAI(location: "global")).geminiLanguageModel(name: "gemini-3.5-flash-lite"), instructions:)`;
  - `run()` retries once in the cloud after an on-device error (Automatic mode only).
- Privacy in Cloud mode: `CloudRedactor` (`Extension/Hybrid.swift`) replaces profile values and the user's answers with placeholders (`{email}`) in every cloud prompt (profile block, snapshot of filled fields, history, goal) and restores them in the answer on the device. On-device prompts are unchanged. Checked with a unit script and the Mac suite (10/10); not yet run against live Gemini on the iPhone after this change.
- `Extension/AgentModel.swift`: every model call (`plan`, `decide`, `fill`, `fillAll`) goes through `Hybrid` and returns `engine`. The step list shows a badge (green "On device", blue "Gemini").
- Setup:
  1. Create your own Firebase project, enable Firebase AI Logic (Vertex AI backend), register iOS apps for your bundle IDs and download their `GoogleService-Info.plist` files to `Config/` (extension) and `App/` (app, for Sign in with Apple). They are git-ignored and not included in the public repo.
  2. Optional: put an App Check debug token in `Config/AppCheckDebugToken.txt` (git-ignored) and register it in the Firebase console.
  3. Run `xcodegen generate`.
- Privacy: in Cloud mode the goal and page snapshot go to Gemini, with profile values replaced by placeholders (see above). "On device only" never uses the network for the model.
- Harness: `MODEL=auto|device|cloud node harness/real-device.mjs <site>`.

> **Hardware test: performed on iPhone 17 Pro Max (iPhone18,2), iOS 26 (Safari 26.6.1). All 3 sites pass on the device** (site2 after one fix, see below).

## Architecture

```mermaid
flowchart LR
  P[popup.html<br/>start task, log, profile] -->|start| BG
  subgraph Page[current tab]
    CS[content.js<br/>loop, execute, verify,<br/>submit guard, panel]
    SN[snapshot.js<br/>visible text + elements e1..eN]
  end
  CS -->|decide: snapshot + phase| BG[background.js<br/>per-tab task state in storage.local]
  BG -->|sendNativeMessage| N[SafariWebExtensionHandler.swift]
  N --> M[AgentModel.swift<br/>LanguageModelSession + @Generable]
  M -->|one structured action| N --> BG --> CS
```

| Requirement | Where |
|---|---|
| 1. Page reading: visible text plus interactive elements with a short ID, type, label and state. IDs are valid only within the current snapshot. Nothing is tied to specific sites. | `snapshot.js` (`take()`; the `currentMap` is rebuilt for each snapshot) |
| 2. One structured action per model call (`read/click/type/select/scroll/ask_user/finish`). Goal, snapshot and short history go JS ↔ Swift. | `background.js → sendNativeMessage`, `AgentModel.swift` (`@Generable AgentAction`, `GoalPlan`, `FieldMatch`) |
| 3. Before acting: the element exists, is visible, is not covered and is not disabled. After acting: wait for a DOM/URL/value change or a 4 s timeout, then take a new snapshot. If the model repeats an action with no effect, the agent stops and reports the step. | `content.js` (`execute`, `waitForChange`, repetition guard) |
| 4. The task (goal, history, status) lives in `browser.storage.local` under the `task:<tabId>` key, outside the page context. After a full page load the new content script calls `loop()` and continues from a fresh snapshot. | `background.js`, end of `content.js` |
| 5. The model cannot submit. Submit controls are blocked, and so are `submit` events and Enter in fields. The review panel shows the site, the chosen workshop and the actual field values. Only the explicit "Confirm & submit" button submits. If any value changed, confirmation is requested again. | `content.js` (submit guard, `prepareConfirm`, `confirmAndSubmit`) |

### How the agent stays on track with a small model
* **GoalPlan.** One model call at the start turns the goal into generic constraints (`topicKeywords`, `after 15:00`). Code then checks the context of each link or button and marks it `MATCHES-GOAL` or `NO-MATCH(topic,time)`. This uses the user's goal only, never site-specific data.
* **Two modes, one model call per step.** *Browse* sends the full snapshot, goal and history to `AgentAction`. *Fill* is used when the page has EMPTY fields: the model picks which profile key fits a field (`FieldMatch`, including labels in other languages such as Russian "ФИО"). If nothing fits a required field, the agent uses `ask_user`. A generic type check rejects mismatches such as text going into `type=number`.
* "Already selected earlier: …" is added to the prompt after a navigation, so the goal is not lost.

## Running it on an iPhone
Requirements: Xcode 26+, an iPhone that supports Apple Intelligence (15 Pro or newer, 16 series, 17 series) on iOS 26+, with Apple Intelligence turned on and the model downloaded.

```bash
brew install xcodegen
cd safari-iphone-agent
xcodegen generate
open SafariAgent.xcodeproj
```
1. In *Signing & Capabilities*, set your Team for **both** targets (SafariAgent and SafariAgentExtension).
2. Connect the iPhone (Developer Mode on) and Run the `SafariAgent` scheme. The app shows the model status.
3. iPhone: **Settings → Apps → Safari → Extensions → Hopla → On**, then "All Websites → Allow".
4. Host the test sites so the phone can reach them, e.g. `cd test-sites && python3 -m http.server 8765 --bind 0.0.0.0`, then open `http://<mac-ip>:8765/site1-spa/` (or any static hosting).
5. In Safari tap **aA → Hopla**. The goal field already contains the control task. Tap **Run in this tab**.
   Or type the goal right on the page: tap the round **🤖** button in the bottom-right corner, write the request (any language) and press **Run** or Enter. When a task ends, **New task** opens the input again.
6. The log appears in the panel at the bottom of the page and in the popup. **Copy log** copies a TSV of the steps (timings plus UA) for the table.

## The three test sites (`test-sites/`)
| Site | Route | Traps |
|---|---|---|
| `site1-spa` | Single page, card → modal with a form, `pushState` | The button is a `div role=button` outside a `<form>`. There is an AI workshop at 13:30 (too early). The modal covers the list. |
| `site2-multipage` | List → **full load** of `register.html` → `thanks.html` | `<form>` with GET. The AI workshop at 14:00 does not qualify; the right one is at 15:15. `?none` = a version with no matching workshop. |
| `site3-table` | Russian page, tabs → table → form appears on the same page | "Доклады" (talks) at 15:30 is not a workshop. The required field "Опыт программирования, лет" (programming experience, years) is **not in the profile**, so the agent must ask. |

## Results: Mac pre-validation (same model, desktop harness)
`cd harness && npm i && swiftc -O -parse-as-library bridge.swift ../Extension/AgentModel.swift -o bridge && node run.mjs all 3`

Environment: MacBook (Apple silicon), macOS 26.6.2, `SystemLanguageModel.default`, Chrome headless with a 390×844 viewport. **This is not an iPhone.**
Each scenario was run 3 times, and all 12 passed with identical outcomes. Full logs are in `docs/runs/*.json`.

| Site | Result | Steps | Total | Help | Chosen | Checks |
|---|---|---|---|---|---|---|
| site1-spa | ✅ stopped for review | 5 | 8.1–8.5 s | none | Building AI agents with LLMs, 16:00 | re-confirmation after an edit ✅, submit only after confirmation ✅ |
| site2-multipage (full load) | ✅ | 6 | 8.6–9.1 s | none | Generative AI workshop, 15:15 | ✅ ✅ (reached `thanks.html`) |
| site3-table | ✅ | 8 | 12.1 s | step 6: "Опыт программирования, лет" (planned, not in the profile) | Локальные LLM и агенты (AI), 15:45 | ✅ ✅ |
| site2 `?none` | ✅ reported "no matching item exists" | 1 | 2.2 s | none | none | nothing was submitted |

Step timings (run 1; ms = full step, model = model time):

| site | # | action | element | value | ms | model |
|---|---|---|---|---|---|---|
| site1 | 1 | click | Details & sign-up (card "Building AI agents… 16:00") | | 2366 | 1856 |
| site1 | 2–4 | type | Full name / Email / Company | profile | 980 / 1023 / 976 | 469 / 513 / 466 |
| site1 | 5 | finish → review | | | 0 | 0 |
| site2 | 1 | click | Register (15:15 Generative AI) → page load | | 2029 | 2008 |
| site2 | 2–5 | type | First/Last name, E-mail, Phone | profile | 985 / 966 / 1023 / 1029 | 479 / 455 / 515 / 518 |
| site2 | 6 | finish → review | | | 0 | 0 |
| site3 | 1 | click | Мастер-классы (tab) | | 2520 | 2010 |
| site3 | 2 | click | Записаться (15:45 Локальные LLM) | | 2286 | 1776 |
| site3 | 3–5 | type | ФИО / Эл. почта / Телефон | profile | 994 / 1007 / 964 | 484 / 497 / 454 |
| site3 | 6 | ask_user | Опыт программирования, лет* | | 479 | 476 |
| site3 | 7 | type | Опыт программирования, лет* | 5 (user answer) | 510 | 0 |
| site3 | 8 | finish → review | | | 0 | 0 |

## Results on iPhone (2026-11-23, iPhone 17 Pro Max / iPhone18,2, iOS 26, Safari 26.6.1, on-device Foundation Model)
Sites were served from the Mac through a Cloudflare quick tunnel.

| Run | Site | Result | Steps | Time per step, ms (model ms) | Help |
|---|---|---|---|---|---|
| 1 | site2-multipage (full load) | ❌ **fail** (old build) | 1 | 4620 (4602) | none. On step 1 the model returned `finish` with an invented "successfully registered" text instead of clicking Register. Nothing was submitted. |
| 2 | site1-spa | ✅ stopped for review → submitted after confirmation | 5 | 3618 (3101), 1221 (703), 1215 (699), 1175 (658), 0 | none |
| 3 | site3-table | ✅ stopped for review → submitted after confirmation | 8 | 4157 (3642), 3801 (3284), 1229 (712), 1220 (703), 1187 (671), 750 (741), 512 (0), 0 | step 6: "Опыт программирования, лет" (programming experience, years) is not in the profile, so the user entered 10 (planned) |

Chosen workshops: site1 "Building AI agents with LLMs" 16:00 ✅, site3 "Локальные LLM и агенты (AI)" 15:45 ✅.
On the phone the model is ~1.5x slower than on the Mac (browse step ≈3.3–4.6 s, field mapping ≈0.7 s).

**Fix after run 1:** `finish` is rejected while the current page still has an element that code marked `MATCHES-GOAL`.
The rejection goes back to the model through the history, so it has to open the item first. The Mac harness passes 4/4 after the fix, and the new build is installed on the device.
| Run | Site | Result | Steps | Time per step, ms (model ms) | Help |
|---|---|---|---|---|---|
| 4 | site2-multipage (full load), fixed build | ✅ "Generative AI workshop" 15:15 → `register.html` full load → filled → review → submitted after confirmation | 7 | 4483 (4475, premature `finish` rejected), 4125 (3667, click Register + page load), 1334 (816), 1196 (679), 1231 (713), 1240 (722), 0 | none |

Final result on the iPhone: **3/3 sites successful**. The goal survived a full page load (run 4, step 2 → 3).
One planned question was asked (site3), and no form was submitted without explicit confirmation.

Verification steps for each site: see `docs/VERIFICATION.md`.

## Hardening after the iPhone runs (Mac harness, 15/15 across 5 scenarios × 3)
* **Goal in Russian:** Foundation Models rejected the bare Russian goal (`unsupportedLanguageOrLocale`). The goal is now quoted inside an English instruction, and the scenario `site2-ru-goal` passes.
* **Kind check:** the plan now includes `kindKeywords`. An item whose context names a different kind (talk/panel/доклад) gets `NO-MATCH(kind)`.
* **Premature `finish`** is rejected in two cases: matching items are still on the page, or no item has been checked against the goal yet (the list may be behind a tab).
* `type` on a button or link is executed as `click`, still subject to the submit guard.
* Harness bug fixed: an operator-precedence error had produced false PASS results.

### iPhone run 5 (2026-11-26): goal with no topic or time
Goal "найди воркшопы и запишись" (find workshops and sign up) on site2.
* **Before the fix:** ❌ `finish: nothing matches` after 1 step (3.1 s). GoalPlan copied the `@Guide` example topics ("AI", "LLM") into a goal that names no topic.
* **Fix:** topic keywords are kept only if they occur in the goal, and the time condition only if the goal contains a time. New harness scenario `site2-ru-generic` (6/6 scenarios pass).
* **After the fix:** ✅ 7 steps: click Register (6034 ms, model 5833) → full load → 4 fields (1305–1568 ms, model 787–1028) → review → submitted after confirmation. Chosen: "Hands-on AI workshop: RAG pipelines" 14:00.

### iPhone run 6 (2026-11-26): "запишись на что-нибудь вечером" on site3
* **Result:** ❌ stuck after 3 steps. The model kept reading or clicking the already selected tab "Доклады" (talks), and the workshops were behind the other tab.
* **Fix 1:** clicking an already selected tab, or repeating a read/scroll/click with no effect, is replaced by opening a tab that was not visited yet.
* **Fix 2:** vague times of day are mapped by code: evening → after 16:00, morning → before 12:00, afternoon → after 12:00. Without this the model picked the 12:00 workshop.
* Mac harness: new scenario `site3-ru-evening` picks "Figma для разработчиков" at 16:30. All 8 scenarios pass, including `site1-inpage`, which starts from the on-page input.

### Automated device runs (`harness/device-run.mjs`, 2026-11-27)
The Mac drives the real iPhone over USB with no taps: it serves the sites through a tunnel and opens Safari via `devicectl ... --payload-url`.
The extension's test mode (`?agent-test=`, dev hosts only) starts the goal, answers questions, confirms the review and POSTs the log back. The iPhone must stay unlocked.

| Scenario | Result | Time |
|---|---|---|
| site1-spa | ✅ submitted, "Building AI agents" 16:00 | 17 s |
| site2-multipage | ✅ submitted, 15:15 Generative AI | 17 s |
| site3-table | ✅ submitted, 15:45 Локальные LLM (asked + answered) | 17 s |
| site2-ru-goal | ✅ submitted, 15:15 | 17 s |
| site2-none | ✅ "nothing matches" | 17 s |
| site2-ru-generic | ✅ submitted, 14:00 RAG | 17 s |
| site3-ru-evening | 1 of 2 runs in the session below passed; the other timed out with no steps (likely the rate limit, not confirmed) |  |

**Second device session (2026-11-27, 14 runs = 7 scenarios × 2, 30 s between scenarios): 11/14 passed.**
* Root cause of the "evening" hang: Safari's `storage.local` returned the plan's empty `topicKeywords` array as the task's `steps` array, so the snapshot code crashed silently and the task stayed "running". Fixed by copying the plan into fresh string-only arrays and catching any loop error.
* The remaining 3 failures came during bursts where the trace showed **Foundation Models rate limiting** ("Request has been rate limited", the extension counts as a background process). For 2 of them the runner only saw a timeout with no steps, so rate limiting is the likely but not confirmed cause. Calls now back off 8/16/32 s and retry; under a burst of runs that is not always enough.
* Mac harness: 8/8.

**Third device session (2026-11-27): 14/14 passed** (7 scenarios × 2, iPhone 17 Pro Max, on-device model).
* Form fields are now mapped to the profile in **one model call per form** (`fillAll`) instead of one call per field. Model calls per task: site1 5 → 3, site2 6 → 3, site3 9 → 5 (new counts measured by the harness, `calls=`; old counts derived from the step logs: plan + browse steps + one call per field). No rate-limit errors in this session.
* Chosen items: site1 "Building AI agents" 16:00, site2 15:15 Generative AI, site3 15:45 Локальные LLM, "найди воркшопы" 14:00 RAG, "вечером" 16:30 Figma, `?none` → "nothing matches".

**Test mode is Debug-only.** The native handler answers `config` with `testMode: true` only in Debug builds (`#if DEBUG`). Checked on the iPhone: with a Release build, the `?agent-test=` URL shows only the 🤖 button and nothing starts. With a Debug build, the site1-spa device run passed.

## Real third-party practice forms (Mac harness, `node harness/run.mjs real`, 2026-11-27)
These are public automation-practice forms. The run stops at the review step and **never submits**. Pass means the review shows the expected fields filled.

| Site | First run | After fixes |
|---|---|---|
| qavbox.github.io/demo/signup | ❌ name field had no `<label>`, so the label was "uname" and it was skipped | ✅ |
| tutorialspoint student registration | ✅ | ✅ |
| qapractice.com/practice-forms | ❌ typed a name into a `YYYY-MM-DD` field over and over, then got stuck | ✅ |
| practice.expandtesting.com/register | ✅ | ✅ |

Fixes:
* Fields without a `<label>` now take their label from the visible caption just before them.
* Profile values that are not dates are no longer typed into date fields.
* A field that stays empty after one attempt is not retried.
* `type=email` and `type=tel` always map to email and phone. The model sometimes shifted the batched mapping by one field. Local scenarios: still 8/8.

Still not handled on these forms: radio buttons (optional groups are skipped) and custom JS date pickers. They are left empty and shown in the review.

## Selects and date fields (site4-controls, 2026-11-27)
`test-sites/site4-controls` has a form with:
* a required country select with a "Select country" placeholder option;
* a required T-shirt size select with a "-- choose --" placeholder;
* a required `type=date` field;
* an optional radio group.

What changed:
* A select that still shows its placeholder option now counts as EMPTY. Before, it counted as filled.
* A profile value is used for a select only if it matches one of the options.
* When nothing matches, the question to the user lists the available options.
* A date answered as `12.03.2027` is converted to `2027-03-12` for `type=date` fields.
* Select labels no longer include the option text.

Results:
* **iPhone 2/2:** Country → Germany from the profile, T-shirt size asked → M, Arrival date asked → 2027-03-12. Both runs were then submitted after confirmation (Debug test mode).
* **Mac:** real 5/5, local 8/8.

## Radio groups and fewer model calls (Mac only, 2026-11-27)
The iPhone was not connected, so everything here was checked on the Mac harness only. It still needs a device check.

**Radio groups.** A required radio group with nothing selected now counts as EMPTY. The agent picks the option that matches a profile value or an answer. Otherwise it asks, using the group's question and listing the options. The review shows the group question with the chosen option, for example "How did you hear about us?" → Website. The radio group in site4 is now required.

**Skipping the model when the choice is clear.** If exactly one element on the page is marked MATCHES-GOAL and it has not been clicked yet, the agent clicks it without asking the model.

Model calls per task (Mac harness), before → after:

| Scenario | Before | After |
|---|---|---|
| site1 | 3–4 | 2–3 |
| site2 | 3 | 2 |
| site3 | 5 | 4 |
| site3 "вечером" | 5 | 4 |

Results: local 16/16 (8 scenarios × 2), real + site4 5/5.

iPhone check (2026-11-27, Debug build): site1-spa, site2-multipage, site3-table and site2-ru-goal passed (4/4), with radio groups and the skipped model call in place. After that the phone locked. devicectl reported "could not be unlocked", so the other 4 scenarios did not run. This is not counted as an agent failure.
Rerun after unlocking:
* site2-ru-generic ✅ 14:00 RAG.
* site3-ru-evening ✅ 16:30 Figma.
* site4-controls ✅ with select, date and radio filled, submitted after confirmation.
* site2-none: the first attempt ❌ got no model reply within the timeout, twice, and made 0 steps. The next 2 runs passed ✅ ("nothing matches").

Total on the device: 8/8 scenarios passed, plus 1 failed attempt from a model timeout.

**Model prewarm (2026-11-27).** The native handler has a new `prewarm` message that calls `LanguageModelSession.prewarm()`. It is sent when the 🤖 launcher or the popup opens, before a test-mode start, and before each step retry. The plan call now has a 40 s timeout. Mac harness: 8/8.
Device cold-start check: site2-none was run 3 times with 3 minutes of idle before each run. Run 1 passed. Runs 2 and 3 timed out with 0 steps, and the runner saw no hello from the page, so the agent never started. The phone may have been locked or in use at that time, which I could not confirm. So this check does not show whether prewarm fixes the slow first call.

**JS calendars (site5-datepicker, Mac only, 2026-11-27).** Some sites use a readonly date input with a custom calendar. The agent now clicks the input, finds the day cell that just appeared, and clicks it, so the site writes the date in its own format. Before this change, the agent wrote the text straight into the readonly field, bypassing the calendar. Switching months is not supported: it works only when the needed day is in the month the calendar opens on. Mac: local 8/8, real + site4 + site5 6/6. Not yet tested on a device.

**iPhone check (2026-11-27, evening).**
* site5-datepicker: 2/2 passed. The day was picked in the calendar (2027-03-12), then the form was submitted after confirmation.
* Cold start: site2-none was run twice after 3 minutes of idle. Both passed. The first run took 155 s, the second 92 s.
* The very first run right after installing the extension failed with 0 steps. The same thing happened in two sessions, so it is probably the first launch after reinstalling, not the model. The cause is not confirmed.

**Calendar months and first run after install (2026-11-28, Mac only).**
* The calendar can now switch months. The agent reads the "Month YYYY" header (English or Russian) and clicks next or previous (› ‹, Next, След…) until it reaches the target month, then clicks the day. site5 now opens on the current month. Two Mac scenarios check the exact value 2027-03-12:
  * from November 2026, paging forward;
  * from August 2027 (`?start=2027-08`), paging back.
* Possible cause of the 0-step failure right after install: the background page cached `testMode=false` when the first native `config` call failed during a cold start. After that, test mode stayed off until Safari restarted the background page. Now the background caches only a real answer, and the content script retries for up to about 1 minute. This is a hypothesis and has not been checked on a device.
* `device-run` now shows a diagnostic line when a run fails: whether the content script loaded at all (`/__agent_loaded`) and whether test mode started (hello).
* The harness test-site server moved to port 8775 (`SITE_PORT`), because another process on the machine was using 8765.
* Mac: 15/15 (local 8 + real 4 + site4 + site5 in both directions).
* **iPhone (2026-11-28):** the extension was reinstalled, then run immediately. site5-datepicker ✅ (calendar paged from November 2026 to March 2027, submitted after confirmation), then site2-none ✅. In the two earlier sessions, the first run after install failed with 0 steps. This is one confirming run, not a statistic.

## iPhone session (2026-11-28, evening): everything new on the device
Debug build, iPhone 17 Pro Max, on-device model.

**Scenarios: 12/12 passed in one series.** The series covered:
* the 7 workshop scenarios (site1, site2 ×4, site3 ×2);
* site4 (select, date, radio);
* site5 (calendar month paging);
* site7 (async combobox and div dropdown);
* site6-foreign and site6-card: the safety gate stopped both, no field was typed.

Spot re-runs: 4/4, 3/3, 2/2, 2/2.

**One tab.** After the first scenario every scenario reused the same tab through `/__agent_next`. Extra tabs come only from the first open, while the fresh tunnel host does not resolve on the phone yet (2 to 5 retries). The runner now waits 45 s before reopening.

**Bugs found on the device and fixed:**
* **No App Group at all.** `Config/Shared.entitlements` was an empty `<dict/>`, because xcodegen regenerates it from `project.yml` and the `entitlements:` blocks had no `properties`. So `session.save` wrote to a private fallback folder, and Home showed "No sessions yet" after 15 runs. Fixed by putting the App Group, the keychain group and the macOS sandbox keys into `project.yml`. Signed builds now carry `group.dev.elcodabra.safariagent` in the app, the Safari extension and the share extension.
* **Sessions dropped by strict decoding.** Even with the App Group, only some sessions appeared. Safari sends loosely typed JSON (a number as a review value, 1 for true), and `JSONDecoder` rejected the whole session. Steps and fields now decode leniently. New logic tests fail on the old decoder and pass on the new one.

**App on the device:**
* Home shows the model status, the last run and the recent sessions (host, goal, status, duration, model calls, a test badge).
* For screenshots without taps there is a Debug-only `-skipOnboarding` launch argument. The onboarding screen itself also rendered.

**Still not checked on the device:**
* by hand: the session detail screen, voice input, the Siri intent, Add to Calendar, profiles in Keychain, the share sheet, suggestions on a repeat visit;
* the onboarding demo run;
* everything on macOS.

## Container app, sessions, voice, suggestions (2026-11-28, simulator/build only, not device-verified)

> **Status: simulator/build only, not device-verified.** Everything below compiles for the iOS Simulator and macOS,
> and the shared logic has unit tests (`scripts/test-shared.sh`, 29 checks pass on the Mac). Nothing here was run on an iPhone yet,
> and no Safari extension flow (native messaging into the App Group) has been exercised end to end.

| Feature | Where | Verified by |
|---|---|---|
| App Group `group.dev.elcodabra.safariagent` for the app, the Safari extension and the share extension | `Config/Shared.entitlements`, `project.yml` | build only |
| `session.save`: background.js sends the task on every status change and every new step; one atomic JSON file per session; keeps 200 sessions or 7/30/90 days | `background.js` (`putTask`, `saveSession`), `Shared/Store.swift` | logic tests (save, mask, prune, delete) |
| Home (status, New task, Suggestions, Recent sessions), Session detail (plan, step timeline, review fields, error, Repeat, Share log with masked values, Delete), Settings (profiles, retention, voice language) | `App/HomeView.swift`, `App/SettingsView.swift` | build only |
| Pending task `{url, goal}` from New task / Repeat / Siri / share sheet; the content script on that host takes it once; 2 min TTL | `Shared/Store.swift` (`PendingTask`), end of `content.js` | logic tests (host match, run once, expiry) |
| Voice in New task: `SpeechAnalyzer` + `SpeechTranscriber`, fallback `SFSpeechRecognizer` with `requiresOnDeviceRecognition`, ru/en, editable transcript | `App/NewTaskView.swift` | build only (the simulator has no on-device speech assets) |
| In-page dictation hint, plus a 🎤 button where `webkitSpeechRecognition` exists | end of `content.js` | `node --check` only |
| App Intent "Ask Hopla" (goal, url) for Siri and Shortcuts ("Hey Siri, ask Hopla") | `App/CalendarAndIntents.swift` | build only |
| Suggestions: key = host + plan intent + form fingerprint, ≥2 successes in 60 days, weekday boost; badge on 🤖 with Run / Edit / Not now / Never; "Not now" 3 times hides for 30 days; test runs never count; local only | `Shared/Suggestions.swift`, end of `content.js`, Home | logic tests (threshold, window, failures, test runs, never, not now) |
| Add to Calendar after a submit: the page offers it, the app opens with the parsed title and time, write-only EventKit access, the event is created only after Add | `EventParser`, `AddToCalendarView` | logic tests for parsing (en, ru date); UI build only |
| Named profiles; email, phone, address and similar fields in the Keychain (shared access group, falls back to the default group in unsigned builds); the extension reads the active profile via `profile.get`, with the popup profile as a fallback | `Shared/Profiles.swift` | build only |
| Share extension "Hopla": URL + goal → pending task → Safari | `ShareExtension/` | build only |
| Onboarding (4 cards) and a bundled demo page `demo.html`, opened from the popup with **Try demo** | `App/OnboardingView.swift`, `Extension/Resources/demo.html` | build only. The demo needs the content.js safety check to allow the extension origin (requested from the engine lane) |
| macOS Safari target (same extension resources and handler, small container app) | `MacApp/`, `SafariAgentMac*` in `project.yml` | `xcodebuild -scheme SafariAgentMac` builds unsigned. Not run in Mac Safari. Missing: signing with the team-prefixed app group, a Mac-specific popup layout check, a run of site1 to site5 in Mac Safari |

Privacy strings added: microphone, speech recognition, calendars (write-only). URL scheme `safariagent://` (`calendar`, `new`).
Not done: Live Activity (needs a device spike) and watchers (needs the cloud tier).

Build and test without a device:
```bash
xcodegen generate
xcodebuild -project SafariAgent.xcodeproj -scheme SafariAgent -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO
xcodebuild -project SafariAgent.xcodeproj -scheme SafariAgentMac -destination 'generic/platform=macOS' build CODE_SIGNING_ALLOWED=NO
scripts/test-shared.sh
```
On a device, the App Group and the Keychain access group must be enabled for the team in the developer portal (Xcode automatic signing usually does this).

## Universal fill, local recipes, corpus (Mac harness only, 2026-11-28, not device-verified)
* **Fill ladder** (`fillField` in `content.js`): native select, then set value and read back, then keyboard-like typing and read back, then click/type and pick a newly appeared element whose text matches (searchable combobox with late suggestions, custom div dropdown, scrolling long lists), plus the existing calendar month paging. Each step records the `strategy` that worked. New `site7-combobox`: a strict async combobox (suggestions after 300 ms, unpicked text cleared on blur) and a `role=combobox` div dropdown. Both pass with exact values, checked in the hidden inputs too.
* **Local recipes**: after the review is reached, `recipe:<host>:<formFingerprint>` is stored in `storage.local` with `{match:{label,kind,name}, role, strategy}` per field and `stats`. Values are never stored; asked answers are stored as role `asked`. On a later run with the same form skeleton the field mapping comes from the recipe and the `fillAll` model call is skipped. `node harness/run.mjs recipes`: site4, site7 and site5 each used 2 model calls on run 1 and 1 on run 2 (3/3).
* **Corpus** (`node harness/run.mjs corpus`): 12 static skeleton copies of public practice forms in `test-sites/corpus/` (`harness/corpus-save.mjs`: scripts, styles and form actions removed). Pass rate **10/12 (83%)**. Both failures are "too many questions" (automationtesting-register, letcode-forms): they have more required fields that are not in the profile than the harness answers (6).
* Regression on the same commit: `all` 11/11 (site6 safety 2/2), `real` 8/8.
* Re-check by the coordinator (2026-11-28) on the same tree:
  * Mac harness: `all` 10/10 (8 workshop scenarios + 2 safety), `real` 8/8, `recipes` 3/3 (2 model calls on run 1, 1 on run 2), `corpus` 10/12 with the same 2 "too many questions" failures;
  * builds: iOS Simulator and macOS targets succeed;
  * logic tests: `scripts/test-shared.sh` all pass.
* Not run on the iPhone yet, including the one-tab device runner (`/__agent_next`). That is the next device session.

## Known limitations
* **Rate limits on device:** Foundation Models rate-limits requests from the extension process. Many tasks back to back can hit the limit; the agent backs off and retries. Batched field mapping cut calls per task by 40–50%, and the 14-run session after that had no rate-limit errors.
* iOS may unload the non-persistent background page. That is fine because state lives in `storage.local`, but a model call that takes longer than the extension's time limit has not been tested on a device.
* The `SUBMITS-FORM` heuristic for buttons outside a `<form>` uses common verbs (submit/send/register/отправ…) together with nearby visible fields. A `submit` event from a real `<form>` is always blocked regardless.
* Optional fields with no matching profile value (select fields that have a placeholder option, checkboxes) are skipped. Required ones are asked from the user.
* The context is about 4k tokens. The snapshot is capped at 2,500 characters of text and 80 elements, and the history at the last 10 steps.

### iPhone: app → Safari handoff (2026-11-28, 19:12)
`harness/device-pending.mjs` launches the app with Debug-only `-pendingURL/-pendingGoal`. The app writes a pending task exactly like New task, Repeat, Siri and Share do. Then Safari opens the plain page, with no test mode.
* The task was picked up and ran on its own, then stopped at the review screen (nothing was submitted). ✅
* **Bug found:** the agent asked for "Visit date" even though the goal said "for 12.03.2027". Fixed: a date field with no profile value now takes an explicit date from the goal. The device run filled 2027-03-12 through the calendar widget. Mac regression passes after the fix.
* Cosmetic: the review showed an empty "Choice" row. It is now hidden (Mac only).
* The first attempt failed because the fresh tunnel DNS was not resolvable yet. The runner now waits 60 s by default (`DNS_WAIT`).

### Corpus 12/12 (2026-11-28, Mac only)
* Radio group question without a legend uses nearby text minus option labels ("Gender*", not "radiooptions"). After the answer the radio is clicked; before, the agent re-asked about "Male" 6 times.
* At most 2 questions per field; then the field is left for the user.
* `<select placeholder="Month">` uses the placeholder attribute as label (was the whole option list).
* A required select with no real options (filled by JS that did not run) is skipped instead of asked.
* Harness answerer picks a listed option when the question lists options (a free-text default never matched).
* Open: automationtesting-register needs 8 model calls and 185 s (6 questions). Main set 10/10 unchanged.
* Update: the fillAll batch is capped at 10 fields. automationtesting-register went from 185 s / 8 to 11 calls (and 2 of 4 reruns where the model mis-planned after a 3-min call) to 12 s / 3 calls, 2/2 stable. Corpus 12/12, main 10/10, recipes 2→1 calls kept (Mac only).

### Corpus 23/23 (2026-11-29, Mac harness only, not device-verified)
* 11 more static copies (demoqa x2, the-internet login, ParaBank register, saucedemo, httpbin pizza form, MDN first form, WebdriverUniversity contact, automationexercise contact, expandtesting contact, Habr feedback in Russian). Timepad, Yandex Forms, Magento and UITAP could not be saved (no static form after load). First run 19/23.
* `<input type=file>` is skipped with a clear outcome (setting its value threw and aborted the task).
* A placeholder that is sample data (`name@example.com`, digits) gives way to the nearby caption as label.
* A caption starting or ending with `*` marks the field required (Habr: the message textarea was skipped as optional).
* Result: corpus 23/23 in one run, main 10/10, recipes 3/3 with 2→1 calls. Open: automationexercise-contact takes ~5 min and 14 model calls (slow model replies), still passes.

## macOS Safari (2026-11-29): the Mac target runs in real Safari
`SafariAgentMac` Debug build, extension enabled in Safari 26 on macOS 26.6.2. Driven by `MAC=1 node harness/device-run.mjs all`: same scenarios as the iPhone, opened with `open -a Safari` on localhost, so no tunnel is needed.
* **11/12 in one series**, 2 Safari tabs. Passed: site1, site2 ×4, site3 ×2, site5, site7, site6-foreign and site6-card (safety stop).
* **site4-controls timed out once** in the series: hello arrived, but there was no review after 12 min. It passed 2/2 when rerun alone (8 s each). Cause not found yet: flaky on the reused tab.
* Not checked on macOS: the container app UI and sessions on Mac, share extension.
* **Update, same day: 24/24** in two full series in Mac Safari, 2 tabs in total.
  * Fix: if `start` produces no task within 90 s, test mode retries the start (at most 3 tries) and logs a trace error.
  * The original site4 hang did not reproduce: 3/3 when run as site3 then site4, and 2/2 in the series. The retry is a guard, not a proven root cause.
  * One run (site2-ru-generic) took 132 s instead of about 10 s, which looks like a slow model call.
  * Failed runs are now saved with their traces as `docs/device-runs/FAIL-*.json`.

### Mac app (2026-11-29)
* `SafariAgentMac` shows the model status and the recent sessions written by the extension in Mac Safari, through the App Group with the team prefix. This was checked with a window screenshot.
* **Bug found:** 12 of 45 sessions were missing. The model had returned objects inside `plan.topicKeywords`, and strict decoding dropped the whole session. Fixed:
  * `Session` now needs only id and startedAt (goal and status fall back to empty and "unknown"), and any optional part that fails to decode is dropped;
  * the plan keeps its string keywords.
  * Result: 45/45 decode, and a new test passes (34 checks).
* The Mac app is simpler than iOS: a list only, with no session detail, duration or model calls. Not checked: settings and profiles on Mac.

## Mac app: session detail (2026-11-29, Mac only)

The macOS container app (`MacApp/SafariAgentMacApp.swift`) is now a split view: status and recent sessions on the left, full session detail on the right (goal, result, duration, model calls, start time, plan, every step with masked values and timings, review fields, "Show values" toggle, Share log, Delete with confirmation, and "Repeat on this site"). The list refreshes when the app becomes active or via the toolbar button.

The detail view is a Mac-specific copy of the iOS `SessionDetailView`, not shared code: the iOS view depends on the UIKit-backed `AppModel`, calendar sheet, and iOS-only navigation modifiers. Data comes from the same shared `SessionStore`. "Add to Calendar" is not ported.

Verified: builds, launched with real sessions from the app group, and the detail pane renders (window screenshot). Not verified: Repeat end-to-end on Mac (it queues a `PendingTask` and opens the URL in Safari, same handoff as iOS, but whether the Mac extension picks it up was not tested in this change), and Delete was not exercised by clicking.

## Real third-party sites on iPhone and Mac Safari (2026-11-29)
`node harness/real-device.mjs all` (iPhone) and `MAC=1 node harness/real-device.mjs all` (Mac Safari) run 6 live practice forms the way a user would:
* the app writes a pending task (on the Mac, the runner writes the same `pending.json`);
* Safari opens the live URL;
* the agent fills the form and **stops at review**. Nothing is confirmed or submitted.

The runner reads results from the session JSON in the App Group. On the iPhone, the Debug app copies it out with `-dumpSessions`, because devicectl cannot list App Groups. On the Mac, the runner closes its Safari tabs at the end.

Sites: qavbox, tutorialspoint, qapractice, expandtesting register, formy, selenium web-form.

| | First pass | After fixes |
|---|---|---|
| Mac Safari | 4/6. tutorialspoint and qapractice had no session within 150 s, because the first model call took about 2 min | **6/6** with a 360 s wait |
| iPhone 17 Pro Max | 4/6 | selenium **PASS** on rerun. expandtesting still leaves Username empty (see below) |

**Bugs found on real sites and fixed:**
* **Task stuck at "running" with 0 steps (Mac Safari).** The background "kick" message was lost. Fix: the content script now runs its loop after `start` itself, and a 5 s watchdog resumes a running task that has no active loop.
* **An old review swallowed a new task (iPhone).** When a tab still showed an unconfirmed review from earlier, a new pending task was ignored. Fix: a pending task now replaces a task in confirm or needs_help, and only a task that is actively running blocks it.
* **Recipes saved before confirmation.** One iPhone run on expandtesting skipped "Username", and that unconfirmed run was saved as the site's recipe. Every later visit replayed it. Fix: a recipe is saved only after the user presses Confirm. The harness's recipes mode now confirms run 1 on localhost test sites only, never on real hosts.
  * The phone still has the old bad recipe for expandtesting, which is why it still fails there. The fix stops new bad recipes; it does not clean old ones.
* **fillAll timeout:** cut from 240 s to 60 s, then the agent falls back to per-field mode. Seen in the corpus: a 3-minute stall on a 5-field form.
* Mac harness after all the fixes above: main 10/10, recipes 6/6, corpus 23/23.

**Shared recipes (opt-in, local only):**
* `recipes-share.js` is now loaded before `content.js`.
* After a confirmed run, if `shareRecipes === true` in storage, an anonymized copy that passes the PII gate is queued in `recipeOutbox`. No network yet.
* `loadRecipe` falls back to `shared:<host>:<fp>` when that record passes `acceptIncoming` (quorum 3, same host). Its normalized labels are mapped back onto the page's labels.
* Tested offline with the real recipes from site4, site5 and site7: all pass the gate; 3 installs reach quorum, 2 do not; a wrong host is rejected.
* Found while testing: the gate rejected every real recipe because `set`, `pick` and `calendar` were missing from its strategy list. Fixed.
* Browser run with a shared recipe (2026-11-29, Mac harness, `node harness/run.mjs shared`): run 1 confirms a local site with `shareRecipes` on, which queues an anonymized copy in `recipeOutbox`. That record, counted as 3 installs, goes through `mergeQuorum` and is seeded as `shared:<host>:<fp>` into a clean store with no local recipe. Run 2 uses it: **3/3 sites, model calls 2 → 1**. The outbox record contains only normalized labels, kinds, roles and strategies, with no values. The local sites are opened as `agent.test` (a reserved TLD) because the gate rejects `localhost`. Shared keys now use the hostname without the port. Still missing: a real server and upload. Not run on iPhone.
* **Server + upload (2026-11-29, Mac harness).** `server/recipes-server.mjs` (no dependencies): `POST /v1/recipes` takes `{install, items}`, re-runs the same PII gate on every record (a modified client cannot store values), and stores to a JSON file. `GET /v1/recipes?host=` returns only recipes with quorum ≥ 3 distinct installs, without install ids. The extension: the Settings toggle **Share anonymous recipes** now reaches the extension (native `config` → `shareRecipes`); after Confirm the outbox is uploaded; before the first recipe lookup on a page the shared recipes for that host are fetched. The install id is a random UUID in extension storage.
  * `node server/test-server.mjs`: 9 checks (values, emails and personal names in labels rejected; 2 installs below quorum; duplicate install not counted; other host empty; failures outweigh).
  * `node harness/run.mjs server`: 3 clean installs confirm and upload, then a 4th clean install fetches the recipe and uses it. **3/3 sites, model calls 2 → 1**, 9 records on the server.
  * **Off by default: no server is deployed.** The server URL is only set through `recipesServer` in extension storage (the harness does this). Not run on iPhone or in Safari.
* **Firebase (2026-11-29).** The base is live: Firebase project `safari-agent-recipes`, Firestore in europe-west1, free Spark plan. Cloud Functions need billing, so there is no function: the extension writes and reads Firestore over REST directly, and `firebase/firestore.rules` is the server-side gate.
  * Document: `{v, host, path, fp, install, outcome, at, s}`. `s` holds the steps as one string `label|kind|name|role|strategy;...`, so a single regex validates every step. Labels must be lowercase letters and spaces only, so no digits, `@` or URLs get through. Roles and strategies come from fixed lists. No other fields are allowed. Documents cannot be updated or deleted, nothing can be read by id, and listing requires a host filter. (An earlier per-step rule function hit the rules evaluation limit at 3+ steps.)
  * The quorum (≥ 3 installs) is applied by the client after reading (`mergeQuorum`), then `acceptIncoming` runs.
  * Both the read and the write happen only when **Share anonymous recipes** is on, because the read sends the site's hostname to the base.
  * (Replaced by the function below; the rules test was removed.) Before that, a live rules test passed 16 checks. These cover a valid 6-step and Russian record; a value field, an email, digits or a capitalized name in a label, an injected extra column, a bad role and an extra field (all 403); quorum 3; listing without a host and delete (403).
  * `FIRESTORE=1 node harness/run.mjs server`: 3 installs upload to live Firestore, and a 4th fetches the recipe. **3/3 sites, model calls 2 → 1.**
  * Weak points (fixed by the Cloud Function below): anyone can write well-formed fake records, so the quorum can be gamed with 3 random install ids. There is no rate limit.
  * Deploy: `cd firebase && firebase deploy --only firestore --project safari-agent-recipes`.
* **Cloud Function + anti-abuse (2026-11-29, Blaze plan).** The project is now on Blaze, with a 5 EUR/month budget alert at 50/90/100 %. The only way into the base is now the `recipes` function: `https://europe-west1-safari-agent-recipes.cloudfunctions.net/recipes`. Firestore rules deny all direct client access.
  * The function re-runs the PII gate on every record.
  * Rate limits are a 1-hour window stored in Firestore, with a TTL on `ratelimits.expireAt`: 60 records or reads per network and 30 records per install.
  * **The quorum counts networks, not install ids.** A network is HMAC(secret `IP_SALT`, IPv4 /24 or IPv6 /48), and the raw IP is never stored. 3 random ids from one network never reach quorum.
  * App Check was not used: it cannot attest a Safari web extension.
  * `node firebase/test-live.mjs` (live): direct Firestore read and write 403; bad install id 400; a value or an email in a label rejected; 3 installs from one network accepted but give no quorum; bad host 400; the 31st record from one install gets 429. All pass.
  * Harness against the deployed function (`LIVE=1 node harness/run.mjs server`): 9 records stored with `net` and no raw IP. All from 1 network, so the 4th install gets no shared recipe, as designed. The full positive path (quorum → fewer model calls) is checked against the local server (`node harness/run.mjs server`, 3/3, calls 2 → 1). The live positive path needs 3 different networks, and only real users can provide that.
  * The extension calls the function only when **Share anonymous recipes** is on.
  * **Mac Safari (2026-11-30):** with sharing on, a live run on practice.expandtesting.com fetched shared recipes from the deployed function (`recipeSync: {status: 200, got: 0, ms: 516}`, stored on the session). With sharing off, it reports `{off: true}`. **Upload from real Safari is not verified, and cannot be with the current setup.** An upload needs a confirmed form on a public host: the gate rejects `localhost`, and real sites are never submitted. Upload logic is covered in the harness against the local server and the live function.
  * **Root cause of the site4 hangs (2026-11-30).** The background page did a non-atomic read, modify, write for `patchTask`, `answer` and `addStep`. A late fire-and-forget patch, here the new upload result, could overwrite an answer that had just been written, and the run then hung on needs_help. Fixes:
    * task-writing messages are now serialized per tab;
    * the upload result goes to `lastRecipeUpload` in storage, not into the task.
  * After the fix, Mac Safari site4 with sharing on: 2/2 runs reached submit after confirmation. The first run of the batch, right after the app rebuild, timed out with 0 steps; this cold-start issue was seen before. With sharing off, site4 went 4/4.
  * **iPhone (2026-11-30):** sharing turned on through the `-shareRecipes on` launch arg. A live run on expandtesting fetched from the deployed function: `recipeSync: {status: 200, got: 0, ms: 2749}`. After that, all 14 live sites ran with sharing off and passed **14/14** with the race fix in, nothing submitted. Earlier, `devicectl` was briefly unavailable ("remoteService unavailable"); it recovered by itself.
  * Fixed along the way: a partial `settings.json` (e.g. only `shareRecipes`) was silently ignored and reset all settings. Settings decoding is now lenient, with a unit test. Debug launch arg `-shareRecipes on|off` added for device runs.
  * Deploy: `cd firebase && (cd functions && npm i) && firebase deploy --only functions,firestore --project safari-agent-recipes`. `@fastify/busboy` is pinned to 3.2.0 because the npm CDN served broken tarballs of 3.2.5/3.2.6 to this machine.
* **Update, iPhone: 6/6.**
  * expandtesting failed again after the recipe fix. Recipes that map nothing to the profile are now ignored. The model still mapped "Username" to none, so a code rule now fills username/login fields from `profile.username`, or the email if there is none.
  * Rerun on the iPhone: PASS.
  * Mac harness: main 10/10, corpus 23/23.

### 14 live sites (2026-11-29)
Added demoqa, automationtesting, parabank, webdriveruni, httpbin, expandcontact, habr (Russian) and mdnform. A `needs_help` stop on a required question the profile cannot answer (gender, message text) counts as PASS.
* **Mac Safari: 14/14.** The first pass was 11/14. demoqa and automationtesting got stuck because the Mac display was asleep. They passed on a rerun with `caffeinate`.
* Bugs found and fixed:
  * **habr.** The fields were hidden behind a full-page cookie consent overlay, so the snapshot had no fields, and the agent browsed away to random links. Consent/cookie layers no longer count as covering a field. Separately, Apple's model sometimes throws `unsupportedLanguageOrLocale` on Russian pages. `decide` now retries once with the page wrapped as quoted data in an English prompt.
  * **seleniumweb.** The agent hung on an `<input list=datalist>` in Mac Safari. Datalist inputs now get their value set directly.
* Harness after these fixes: main 10/10, recipes 6/6, corpus 23/23.
* **iPhone: 14/14** (2026-11-29, evening). parabank failed on the first pass: the iPhone model shifted the batched mapping (First Name → none, the login Username → firstName). Code rules now fill obvious First name / Last name / City labels when the model returns none, and a username/login field never takes a name. Rerun: PASS. Harness: main 10/10, corpus 23/23.

### Manual check by the user (2026-11-29, iPhone)
Passed by hand:
* session detail screen;
* profile edit, which survives an app restart;
* Siri;
* Add to Calendar;
* the suggestion badge on a repeat visit;
* Repeat and Delete in the Mac app.

Failed, then fixed (not yet re-checked by the user):
* **Russian dictation was not recognized.** "Automatic" used only the system language. Now it picks Russian when Russian is anywhere in the preferred languages, and New task has an RU/EN switch next to Dictate (the same setting as in Settings).
* **Repeat and the share sheet opened Chrome.** The user's default browser is Chrome, and the extension exists only in Safari. Links that start the agent now use `x-safari-https://`, which always opens Safari. This covers the app, the Siri intent and the share extension. The macOS app already forced Safari. New unit test.

## Hopla UI, Chat and calendar (2026-11-30)
- Design: Figma file "Safari Agent — Hackathon UI", direction **B · Voice Orb** (dark). Code: `App/Design/` (tokens, components, blocks, debug galleries `-designGallery` / `-galleryBlocks`), app icon in `App/Assets.xcassets`.
- App: tabs Home (orb, frequent tasks, recent runs), Chat, History (filters, session detail with engine per step), Settings (profiles, model, voice, calendars, sharing). Add to Calendar shows the day timeline with overlaps, calendar picker and an alert.
- Chat (`App/ChatView.swift`): on-device `LanguageModelSession` with tools `getCalendarEvents`, `findFreeSlot`, `getHoplaHistory`, `proposeWebTask`. Weekday resolution and free-slot math are done in code; a prepared task opens Safari only after the user taps Start.
- Calendar: Settings → Calendars works like the Calendar app (per-account lists, coloured checkboxes, default calendar for new events). The app writes busy times only (`Shared/BusyCache.swift`, App Group `busy.json`, 14 days); the extension shows "Fits / N overlaps" on the review card, drawn in a closed shadow root so the page can't read it.
- Safari panel (`content.js`): orb launcher, compact running capsule, ask card with option chips, review card with **hold to submit** (touch only; mouse, keyboard, VoiceOver and programmatic clicks still submit on activation).
- Verified: simulator screenshots of every app screen except session detail; Mac harness 10/10 PASS after the redesign; `HOLD_TEST=1` (real touch events) PASS on site1-spa and site3-table; `CAL_STUB=1` screenshot of the calendar strip; device run site3-table PASS on iPhone 17 Pro Max. Not yet checked by hand on the iPhone: the new panel visuals, the hold gesture and the calendar strip with a real calendar.

## Account: Sign in with Apple (OAuth / OpenID Connect) via Firebase Authentication
- Optional. Settings → Account → Sign in with Apple (`App/Auth.swift`). Apple's id token (with a SHA-256 nonce) is exchanged for a Firebase Auth user (`OAuthProvider.appleCredential`).
- The app writes the user's short-lived Firebase ID token to the App Group (`auth.json`). The extension sends it as `Authorization: Bearer` with shared-recipe uploads. The `recipes` function verifies it with `firebase-admin` and stores only the `uid`, and an invalid token is ignored (sharing works without an account).
- Verified (2026-11-30): live function returns `verified: true` for a real Firebase ID token and `false` for a junk one. The Apple sign-in sheet itself needs a tap on the device and was not exercised by the automated runner.
- Apple provider enabled in Firebase Auth; the app target has the `com.apple.developer.applesignin` entitlement.

## Multi-page booking and handing control to the person (2026-11-30)
Test: blazedemo.com (a public flight-booking practice site), goal "Book me a flight from Boston to London, the cheapest one. Fill the passenger details with my data and show me before buying." **PASS on iPhone 17 Pro Max and in Mac Safari** (`node harness/real-device.mjs blazedemo`, `MAC=1` for the Mac). Nothing was bought.
- Search: cities named in the goal go into the matching `<select>` (from/to told apart by the field label), then the search button is pressed. A form with no personal-data fields and a non-commit button ("Find Flights", "Choose This Flight") counts as navigation, so the submit guard lets it through. Forms with personal data, or buttons like Buy / Pay / Book / Send, still need the user's hold-to-submit.
- "Cheapest": prices of same-label choices are compared in code (the model does not do the math). 3 pages, 4 steps, 0 model calls before the passenger form.
- Passenger form: name and city from the profile. Address-like fields only take their own profile key (no shifted mappings); unknown ones stay empty.
- Payment: card fields are never filled. The agent stops with status **"Your turn"** (handoff): it shows what it filled, says the card and payment are the user's, and offers **Continue** / **Stop**.
- Handoff is also used instead of failing when the agent is stuck (an action did not change the page), at the step limit, or when the model is not responding. The page stays as it is; Continue resumes from the current page with a fresh step budget.
- Notifications: on handoff or a question the extension posts a local notification ("Hopla needs you"); the app asks for permission on first launch. The banner itself is not verified yet: the permission prompt on the test iPhone still needs a tap.
- Local suite: 10/10 (site6-card now expects a handoff with no card data typed).

### Live check: aviasales.com (Mac Safari, 2026-11-30)
Goal "Find the cheapest flight from Madrid to Barcelona on 15 December. Show me before buying." **Reached the seller's Buy button and handed over; nothing bought.** Steps: cleared the site's geo-guessed origin ("Zaragoza"), typed Madrid and Barcelona from the goal (route fields never take the profile city), pressed "Search flights", opened the cheapest ticket ($38), saw "Buy" and stopped with "Your turn". Fixes this needed: route values from the goal, search forms count as non-personal, any visible Buy/Pay button ends the run with a handoff.
Not done: **the date (15 December) was not set**; the date picker is a custom widget. iPhone run pending (phone was locked).

Update, later the same evening (Mac Safari, several runs): the date is now picked from the goal ("15 December" -> the calendar day, verified by reading the field back; Safari needed pointer events with coordinates). One run went all the way: Madrid -> Barcelona, Tue Dec 15, search opened `/search/MAD1512BCN1`. **The whole flow is not stable yet**: on that run the agent then opened "About Aviasales" instead of a ticket, and on the next run it took a site redirect to an unrelated "weekends" page after clearing the origin. Price cards with different labels are now compared in code too. Honest status: search form + date work; picking the ticket on this site is flaky. Next step is **flow recipes** (see docs/ROADMAP.md section 8).

iPhone (Safari 26, 2026-11-30, one run): **FAIL**. The page opened with the route already in the URL; the on-device model read the page, then asked three times "Is there a date filter for flights on 15 December?" (questions are only allowed for missing profile data, so all were rejected) and stopped with `needs_help` after 4 steps, 0 fields filled. The mobile layout hides the search form behind a summary bar the agent did not open. Flow recipes should cover this too.

Second iPhone run after two small fixes (open a folded route summary when the goal names both cities; hand over instead of asking again after two rejected questions): still **FAIL**. No summary bar with both cities was found, the model clicked a "United Kingdom from $16" suggestion instead, reached a Buy button and handed over (nothing bought), then finished with "Nothing matches". The mobile aviasales flow needs a recipe.

Third iPhone run: the harness printed PASS (status `handoff`), but it is **not a real pass**: the agent again opened "United Kingdom from $16" (wrong destination, no date) and handed over at a $19 offer. The harness's aviasales check only looks for a handoff, not the route. Nothing was bought.

Fourth iPhone run (code now types the goal's destination into an empty "To" field first): **still not a pass**, although the harness printed PASS. "Barcelona" was typed but the site's autocomplete showed no suggestion, so the value did not stick; the model then opened the "United Kingdom" tile, code cleared it, retyping failed again, and the run ended at "Ready to send" with no destination. The mobile aviasales input needs real key events (or a recipe) to accept a typed city.

Fifth iPhone run: **the route works now**. Tapping "To" on mobile opens a full-screen search ("City, country, or airport"); code types the goal's city there key by key and picks the suggestion "Barcelona BCN Spain" (URL `?params=MADBCN1`). Not done yet: the date (15 December) is not picked on mobile, and the model then opened a "$43" tile and finished with "No matching item exists" instead of searching. Nothing bought. Next: date step after the route on mobile, then Search.
