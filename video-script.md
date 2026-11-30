# Demo video script (≤ 3:00, English, record on iPhone with screen recording + voice-over)

Before recording:
- Unlock the iPhone.
- Install the latest build (`xcodebuild ... && bash scripts/device-install.sh`).
- Settings → AI model = Automatic. Fill the profile with test data (Test User).
- Close other Safari tabs. Turn on Do Not Disturb.

| Time | Screen | Voice-over |
|---|---|---|
| 0:00 | httpbin pizza form or habr feedback (Russian), scrolling | "Forms on the phone are slow, and often in a language you don't speak. Autofill can't decide what to pick." |
| 0:12 | Safari Agent app: tap mic, say "Order a pizza for me, show me before sending" | "I just say what I want." |
| 0:22 | Safari opens, agent panel shows steps with green **On device** badges | "Apple's on-device Foundation Model reads the page and fills it. Nothing leaves the phone." |
| 0:50 | Confirm sheet with values, tap Confirm (on a TEST page only, e.g. test-sites or httpbin) | "It never submits on its own: I review every field and press Submit." |
| 1:05 | Settings → AI model → Cloud (Gemini) | "Not every phone has Apple Intelligence. Same agent, same code path:" |
| 1:15 | Run habr (Russian page): blue **Gemini** badges | "now each step runs on Gemini through Firebase AI Logic, plugged into the same LanguageModelSession. In Automatic mode this is the fallback when the device model is missing or fails." |
| 1:45 | Code: `Extension/Hybrid.swift` (session(engine:) lines) | "One switch: SystemLanguageModel on device, geminiLanguageModel from Firebase AI Logic in the cloud, protected by App Check." |
| 2:05 | Firestore console: a `seeds`/recipes doc with roles only | "Solved forms become anonymous recipes: field roles, never values, checked by a PII gate and a quorum in Cloud Functions. The next person fills that form with zero model calls." |
| 2:30 | Mac Safari running the same form | "The same extension runs in Safari on the Mac." |
| 2:45 | Title card: "Private first. Cloud when needed. You always press Submit." + repo URL | |

Upload to YouTube as Public, English, and add the link to Devpost.
