# Hopla (Safari Agent): #BuildHybridAI 2026 spec

Deadline: Nov 30, 2026, 14:00 PST (23:00 Madrid). Platform category: **iOS** (Mac Safari as a bonus).

## 1. Pitch (one line)
Tell Safari what you want ("sign me up for the AI workshop after 15:00"), and a private on-device agent fills the form for you. It never submits without your tap, and it falls back to Gemini in the cloud only when the phone has no local model.

## 2. Problem and audience
- Forms on the mobile web are slow and painful: tiny fields, multi-step flows, cookie walls, mixed languages.
- Autofill only knows name, email and address. It can't choose the right event, time slot or option.
- Cloud browser agents send your page content and personal data to a server, and they take actions on their own.
- Audience: iPhone users who register for events, fill applications and book things on mobile, especially in a non-native language (e.g. a Russian speaker in Spain).

## 3. Hybrid AI (the core requirement)
One `LanguageModelSession` API, two models, chosen at runtime:

| Condition | Model | Why |
|---|---|---|
| Apple Intelligence available | `SystemLanguageModel.default` (on device) | private, free, offline |
| Not available (older iPhone, AI off, model not ready) or user picks "Cloud" | `FirebaseAI.firebaseAI(backend: .vertexAI(location: "global")).geminiLanguageModel(name: "gemini-3.5-flash-lite")`, iOS 27+ via Firebase AI Logic | works on every device, larger context |
| On-device error (context overflow, unsupported language) | one retry in the cloud, only if the user allowed cloud | robustness |

- Same `@Generable` structs (`AgentAction`, `FieldMatchList`, `GoalPlan`) on both paths, so structured output is identical.
- Settings: Model = Automatic / On device only / Cloud. Each step records `engine: device|cloud` and `modelMs`, and the UI shows a badge for it.
- Privacy: in "On device only" nothing leaves the phone. In cloud mode the goal, page snapshot and profile go to Gemini via Firebase AI Logic (stated in Settings). TODO if time: send profile keys only.
- App Check protects AI Logic (debug provider during the hackathon).

## 4. Other Firebase pieces
- **Cloud Functions + Firestore:** an anonymous shared recipe base. A solved form is stored as a recipe of roles per field: no values and no PII. The server re-runs the PII gate and requires a quorum from different networks. The next user on that form gets zero model calls.
- Seed recipes for 12 popular hosts.
- Planned (only if time allows): Remote Config for the default cloud model name.

## 5. Features shown in the demo
1. Text or voice goal (Russian/English dictation, on device).
2. The agent reads the page, chooses an item by topic and time, and fills the form from the profile.
3. Ask-user loop for missing required fields.
4. Confirmation sheet: review every field, then tap Submit yourself.
5. The engine badge switches between on device and Cloud (Gemini).
6. Shared recipe hit: a second run skips the model.
7. Share sheet entry ("Repeat and share") plus the Mac Safari version.

## 6. Screens (for design)
1. **Onboarding (3 cards):** "Fill any form by voice" / "Private by default: runs on your iPhone" / "Enable the Safari extension" (steps with toggle illustration).
2. **Home:** goal field + mic button, recent tasks, engine status chip ("On-device ready" / "Cloud fallback").
3. **Profile:** name, email, phone, city, etc., stored locally in Keychain, with a lock icon and the note "never leaves the phone".
4. **Settings:** Model (Automatic / On device / Cloud), Share anonymous recipes toggle with explainer, Privacy.
5. **Safari extension popup:** goal input, live step list (each step: action, element, engine badge, ms), Stop.
6. **Ask-user sheet:** the question plus quick-answer chips.
7. **Confirm sheet:** list of field → value, edit icons, primary "Submit" button, secondary "Cancel". Note: "Nothing was sent to the site yet".
8. **Done:** summary, "Add to Calendar", "Share recipe".
- Visual language: Safari-native, SF Pro, one accent colour. Engine badge: green chip with a device icon / blue chip with a cloud icon. Dark mode is required.

## 7. Demo video (≤ 3 min, English, YouTube)
- 0:00 Problem: a mobile form in a foreign language (15 s).
- 0:15 Voice goal on iPhone 17 Pro Max → agent picks the workshop after 15:00 → fills → confirm (60 s).
- 1:15 Same task on an older iPhone, or with "On device" off: the Cloud badge and Gemini via Firebase AI Logic (30 s).
- 1:45 Shared recipe: a second user, 0 model calls, Firestore shows only roles (25 s).
- 2:10 Mac Safari (15 s).
- 2:25 Architecture slide: Safari extension → native handler → LanguageModelSession(device | Gemini) and Functions/Firestore (25 s).
- 2:50 Close: "Private first, cloud when needed, you always press Submit".

## 8. Submission checklist
- [ ] Firebase AI Logic is imported and called in `Extension/AgentModel.swift`.
- [ ] App Check debug provider set up; token registered.
- [ ] Public GitHub repo, Apache-2.0 LICENSE, README with setup + value proposition.
- [ ] "Built during the submission period" summary (the project started in November 2026).
- [x] YouTube video, public, English: https://youtu.be/APtO1MD6cfE (music + burned-in subtitles, no voice yet; `scripts/make-video.py`).
- [ ] Devpost text: how Firebase AI Logic is used, features, value proposition.
- [ ] TestFlight link, if review allows; otherwise build instructions.

## 9. Honest limits
- Never submits forms. Login, captcha and payment pages are out of scope.
- Cloud mode sends the goal and page text to Gemini. Profile values and the user's answers are replaced by placeholders (`{email}`) before the call and filled back in on the device (`CloudRedactor` in `Extension/Hybrid.swift`).
- Mac version: tested in Safari, distributed as a local build only.
