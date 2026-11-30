# Devpost submission text

## Name
Hopla: hybrid AI agent that gets web tasks done

## Tagline
Say what you need: sign up, book, write to support. Hopla does it in Safari with Apple's on-device model, Gemini via Firebase AI Logic when needed. You confirm before it acts.

## Inspiration
So much of life is small web chores on the phone: sign up for an event, book a table, write to support, register for a course, fill an application. Each one means tiny fields, cookie walls, multi-step flows and often a language you don't speak well. Autofill only knows your name and email, it can't choose "the AI workshop after 15:00" or write the message for you. Cloud browser agents can, but they send everything to a server and act on their own.

Hopla is a personal agent for these tasks: you say what you need, it does the work in the page you're on, and you stay in control of every action that matters.

## What it does
Today Hopla handles the most common kind of web task end to end: finding the right item on a page and completing the form behind it (event sign-ups, bookings, registrations, support and contact requests). The agent core is general (read page, pick one action, verify, repeat), so the same loop navigates, chooses and fills; forms are just where it's proven first.

- A Safari Web Extension plus a SwiftUI app for iPhone (and Mac Safari).
- You type or dictate a goal in any language, e.g. "Sign me up for the AI workshop after 15:00" or "Напиши в поддержку, что не приходит письмо".
- The agent reads the page (visible text + interactive elements), picks the right item, fills fields from your local profile and asks you when something is missing.
- It **never submits**: a review card shows every value, and only you send the form, by holding the Submit button until it fills (a plain tap does nothing, so no accidental sends; VoiceOver and keyboard still work with a normal activation).
- **Your calendar, on device:** the review card shows your day with the new event and any overlaps ("Fits" or "1 overlap"), and "Add to Calendar" shows the whole day before you add. The app shares only busy times with the extension, never titles, and draws them in a closed shadow root that the website can't read.
- **Chat tab:** ask "Am I free on Friday after 16:00?", "What did I sign up for this month?" or "Repeat my last task". It runs on the on-device model with tools for your calendar and Hopla history; schedule math (free slots, overlaps) is computed in code so the small model can't get it wrong. Tasks it prepares open in Safari only after you tap Start.
- **Siri and Shortcuts:** "Ask Hopla", "Hopla, fill this form", "Sign me up with Hopla".
- Solved forms become anonymous "recipes" (field roles, no values) in a shared Firestore base, so the next person on the same form needs zero model calls.

## How we used Firebase AI Logic (hybrid inference)
- Every model call goes through Apple's `LanguageModelSession` with the same `@Generable` schemas (`AgentAction`, `FieldMatchList`, `GoalPlan`).
- `Extension/Hybrid.swift` chooses the model at runtime:
  - **On device:** `SystemLanguageModel.default` when Apple Intelligence is available. Private, free, works offline.
  - **Cloud:** `FirebaseAI.firebaseAI(backend: .vertexAI(location: "global")).geminiLanguageModel(name: "gemini-3.5-flash-lite")`, used when the on-device model is unavailable or when it fails on a step (context window, guardrail, unsupported language).
- Settings: Automatic / On device only / Cloud (Gemini).
- **Profile values never reach the cloud:** before a Gemini call, every profile value and every answer the user gave is replaced by a placeholder (`{email}`, `{fullName}`) in the profile block, the page snapshot (filled fields), the history and the goal. Gemini answers with placeholders, and the device puts the real values back (`CloudRedactor` in `Extension/Hybrid.swift`).
- Each step in the live panel carries an engine badge ("On device" or "Gemini").
- App Check is enforced for AI Logic (debug provider for this build).
- Other Firebase products:
  - **Cloud Functions + Firestore** for the shared recipe base. The server re-runs a PII gate, rate limits per network and install, and requires a quorum from different networks.
  - Seeded recipes for 12 popular hosts.
  - Firestore rules deny all direct client access.

## How we built it
- JavaScript content and background scripts:
  - snapshot, then one structured action per call;
  - verify-after-act;
  - a submit guard;
  - per-tab serialized state.
- A native Swift handler with Foundation Models, plus Firebase AI Logic.
- A puppeteer harness for Mac Safari and a `devicectl` runner that drives the real iPhone 17 Pro Max with no taps. It tests 14 live third-party practice forms on iPhone and in Mac Safari.

## Challenges
- A small on-device model needs help: code checks topic and time constraints, rules fill obvious fields, and one batched call maps the remaining fields. Fewer calls also means fewer on-device rate limits.
- iOS Safari extension quirks:
  - the background page gets suspended;
  - races between messages, which we fixed by serializing per tab;
  - cookie overlays;
  - datalist inputs.
- Privacy: shared recipes must never contain personal data, so a gate runs on both the client and the server.

## Accomplishments
- 14/14 live sites pass on iPhone (on device) and in Mac Safari.
- A complete app and in-page UI designed in Figma (dark "voice orb" direction) and built in SwiftUI and shadow-DOM CSS; the local agent suite still passes 10/10 after the redesign, and a touch test proves a short tap never submits while a hold does.
- Chat answers about the calendar were checked against the on-device model on Mac with fixed sample events: after moving weekday resolution and free-slot math into code, 5/5 answers were factually correct in English and Russian (the Russian wording is still rough; the events card carries the details).
- Hybrid: the same agent runs on Gemini through Firebase AI Logic without changing a single prompt or schema.

## What we learned
- Plugging Gemini into Foundation Models as a `LanguageModel` makes hybrid inference almost free: the cloud is just another model for the same session API.

## What's next
- Broader tasks beyond forms: multi-page flows, comparisons ("find the cheapest slot this week"), and follow-ups from Chat.
- Bring your own MCP servers (Todoist, a company HR portal): read tools in Chat, write tools behind a confirm card, form fields filled from a server (designed in Figma, `docs/ROADMAP.md` §7).
- Event cards in Chat from pages you already used ("find an AI event that fits my Friday").
- Remote Config for the model choice.
- TestFlight.

## Built during the submission period
The project started on Nov 23, 2026 (first commit). Everything was built during the hackathon:
- the extension, the native handler and the app;
- the harnesses;
- the shared recipe base on Firebase;
- the hybrid Firebase AI Logic integration;
- the Figma design (three directions, then the chosen one in full) and its SwiftUI/CSS implementation, the Chat tab and the calendar features.

## Account (Firebase Authentication)
Optional Sign in with Apple (OpenID Connect) exchanged for a Firebase Auth user. The Cloud Function verifies the Firebase ID token and stores only the uid with shared recipes.

Code: https://github.com/elcodabra/safari-agent (Apache-2.0). Key files: `Extension/Hybrid.swift`, `Extension/AgentModel.swift`, `App/Auth.swift`, `firebase/functions/index.js`.
