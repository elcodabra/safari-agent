# Plan: app home screen (sessions + logs), one-tab device runs, suggestion agent, voice input

Status: proposal, 2026-11-28. Nothing below is implemented yet.

## 0. Data flow (shared by all parts)
```
Safari page ──content.js──▶ background.js (task state, storage.local)
                                  │ native message "session.save"
                                  ▼
                 SafariWebExtensionHandler (extension process)
                                  │ writes
                                  ▼
          App Group container  group.dev.elcodabra.safariagent
             sessions/<id>.json   recipes/   patterns.json   settings.json
                                  ▲ reads / watches
                                  │
                        App (SwiftUI): Home, Session detail, Suggestions, Voice
```
* **App Group** is the only way for the app and the extension to share data. Both targets get the `com.apple.security.application-groups` entitlement, set in project.yml.
* **One JSON file per session.** That is simple, crash-safe, and easy to delete per session. Keep the last 200 sessions or 30 days, whichever is smaller. The app can delete everything.
* **Values are stored locally only.** The cloud and shared parts in ROADMAP.md never read sessions directly. Recipes are derived from sessions and anonymized.

## 1. App home screen
* **Home:**
  * status (model ready, extension enabled, last run);
  * a big "New task" button (text or voice);
  * "Suggestions for you" (see part 3);
  * "Recent sessions": a list with host, goal, status (✅ submitted, ⏸ needs help, ❌ failed, 🔍 nothing found), duration and model calls.
* **Session detail:**
  * goal, plan (topic and time conditions), timeline of steps (action, element, value, outcome, model ms);
  * the fields shown at review and what the user changed;
  * error text;
  * buttons "Repeat on this site", "Share log" (a JSON export with values masked by default) and "Delete".
* **Settings:**
  * profile (moved from the popup, which keeps a short link);
  * history retention;
  * opt-in for sharing anonymous recipes;
  * voice language.
* **Starting a task from the app:** save a "pending task" `{url, goal}` to the App Group and open the URL in Safari. The content script on that host picks up the pending task and starts it. The pending task expires after 2 min and runs once.

## 2. Device test runs without new tabs
Today every scenario is opened with `devicectl ... --payload-url`, and each call opens a new Safari tab.
* Open **one** runner tab once: `/__runner?agent-test=...`.
* After a report, the content script in test mode asks `GET /__agent_next`. The Mac answers with the next scenario URL (or `done`), and the same tab navigates there with `location.href`.
* `devicectl` is used again only if no hello arrives for 60 s (the tab was closed or the phone locked). That reopen still creates a tab, but it is rare.
* At the end the runner page shows "finished", and the tab can stay open for the next session.

## 3. Suggestion agent: "you usually do X here"
All on the device and in the free tier. No model is needed for detection.
* **Pattern mining** (in the app or the extension handler, after each session):
  * key = `host` + normalized intent + form fingerprint;
  * the normalized intent comes from the plan we already compute (`itemKind`, topic keywords, time condition), so no extra model call;
  * a pattern becomes a suggestion after ≥2 successful sessions with the same key within 60 days. It is ranked by count and recency, and a weekly rhythm (same weekday) adds a boost.
* **Showing:** when the content script loads on a host with a suggestion, the 🤖 button shows a small badge. Tapping it shows "Repeat: «sign up for an evening workshop»?", with Run, Edit and Not now. It is never auto-run and never a pop-up over the page.
* **Feedback:**
  * "Not now" 3 times hides the suggestion for 30 days;
  * "Never" removes it;
  * accepted and successful runs raise its rank.
* **Recipes:** if a local recipe exists for the fingerprint, the run uses it (fast, few model calls).
* **Home screen:** the same suggestions appear in the app ("On site X you often…"), and tapping one opens the site with a pending task.
* **Privacy:** patterns stay on the device. They are never uploaded, because they describe user behavior, not site structure.

## 4. Voice instructions
* **App:** a mic button on "New task". It uses on-device speech recognition (`SpeechAnalyzer` / `SpeechTranscriber` on iOS 26, `SFSpeechRecognizer` with `requiresOnDeviceRecognition` as a fallback), Russian and English, and shows a live transcript the user can edit before running.
* **In-page launcher:** keyboard dictation already works in the textarea. A mic button calls `webkitSpeechRecognition` where Safari supports it. Otherwise the hint says "tap 🎤 on the keyboard". The extension cannot use native speech APIs directly from the page.
* **Siri / Shortcuts:** an App Intent "Ask Safari Agent" `(goal, url?)` that creates a pending task and opens Safari. This gives "Hey Siri, sign me up on <site>" with no extra UI.
* Voice text goes through the same plan step as typed text. No new model work.

## Order and checks
| Step | Work | Check |
|---|---|---|
| 1 | One-tab runner (`/__agent_next`) | device run of 8 scenarios opens 1 tab, not 8 |
| 2 | App Group + `session.save` + Home and Session detail | run a task in Safari, see it in the app with steps; Mac harness unaffected |
| 3 | Pending task from the app + "Repeat" | tap "Repeat" in the app, Safari opens and runs |
| 4 | Voice: mic in the app, dictation hint in the launcher, App Intent | dictate a Russian goal, see the transcript, the run starts |
| 5 | Pattern mining + badge + suggestions in the app | 2 similar runs on site2 → a suggestion appears on the 3rd visit |
| 6 | Calendar after a submit (EventKit, write-only access) | site1 submit → "Add to Calendar" offers the parsed title and time; the event is created only after a tap |
| 7 | Safety gate before filling: https only, lookalike or foreign form action, payment pages hand control to the user, card fields never filled | test pages: http form, action to another domain, card form → the agent stops with a clear message |
| 8 | Profiles: several named profiles, sensitive fields in Keychain (App Group access group) | switch profile in Settings; review shows values from that profile; Keychain items survive reinstall rules |
| 9 | Share sheet: "Share → Safari Agent" with a URL plus a goal (share extension → pending task → Safari) | share a link from Notes, type a goal, Safari opens and the run starts |
| 10 | Onboarding with a built-in demo site (bundled HTML, first task in 30 s) | fresh install: onboarding → demo run passes without a profile |
| 11 | Live Activity / Dynamic Island for a running task | first a spike: check that Safari keeps the tab's JS running when the app is in the background; build only if it does |
| 12 | macOS Safari version (same extension, macOS target) | Mac Safari runs site1–site5 |
| 13 | Watchers "tell me when registration opens" (paid: server checks the page, push; the device signs up after the user confirms) | after the cloud tier exists |

Each step: Mac harness stays green, device run after steps 1, 2, 4 and 5, commit and an honest README section.

## Product notes
* **Accessibility:** voice goal + filling + a clear review screen is valuable for low-vision and motor-impaired users. Check VoiceOver labels on the panel, the review table and the app. Mention this in the App Store text.
* **Free vs paid:**
  * free: on-device model, local recipes, reading shared recipes, suggestions, voice, calendar, profiles;
  * paid: cloud planner, watchers, server explorer on demand.

## Risks
* The extension process may be suspended before it writes a session. Write on each status change (running → confirm → submitted), not only at the end.
* App Group file writes from two processes: write each session file atomically (temp file + rename). One writer per file, so no locks.
* Suggestions can annoy users. Badge only, no pop-ups, with an easy "never".
