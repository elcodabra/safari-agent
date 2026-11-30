# Hopla demo video: script with voice-over and subtitles (2:50)

Format: iPhone screen recording (Control Center → Screen Recording) plus 2 short Mac clips, voice-over in English.
Subtitles: `docs/video/hopla.en.srt` (upload to YouTube as English captions, or burn them in).

## Before recording
1. Unlock the iPhone, turn on Do Not Disturb, set brightness to max, close all Safari tabs.
2. In the app, Settings:
   - Profile: Default (Test User).
   - AI model: **Automatic**.
   - Share anonymous recipes: on.
3. Do not use your real email or phone number. The profile holds test data only.
4. Live pages used:
   - httpbin.org/forms/post (pizza, English);
   - habr.com/ru/feedback (Russian support form, **never submit**).
   Use **Hold to submit** only on httpbin, which is a test service.

## Shots

| # | Time | Screen (what to do) | Voice-over (English) |
|---|---|---|---|
| 1 | 0:00–0:10 | Safari on habr.com/ru/feedback: scroll the Russian form, cookie banner visible. | So much of life is small web chores on the phone. Sign up, book, write to support. Often in a language you don't speak. |
| 2 | 0:10–0:20 | Open Hopla, Home screen: the orb and the green **On device** chip. | Hopla is a personal agent for these tasks. You just say what you need. |
| 3 | 0:20–0:30 | Tap the orb and say: "Order a pizza for me. Show me before sending." Safari opens httpbin. | "Order a pizza for me. Show me before sending." |
| 4 | 0:30–0:55 | The in-page panel fills the steps: name, phone, email. Each step shows a green **On device** badge. (Size and toppings are not chosen automatically yet: do not claim it.) | Apple's on-device model reads the page and does it step by step, filling in my details from my profile. Nothing has left my iPhone. |
| 5 | 0:55–1:10 | The review card: values and the note "Nothing sent yet". Press and hold **Hold to submit**. | It never sends on its own. I review every value, and only a long press submits. |
| 6 | 1:10–1:20 | Settings → AI model → **Cloud**. Point at the text about Firebase AI Logic. | Not every phone has Apple Intelligence. So Hopla is hybrid. |
| 7 | 1:20–1:45 | Run habr.com: "Напиши в поддержку, что не приходит письмо подтверждения. Покажи перед отправкой." Steps show the blue **Gemini** badges, the message gets filled. **Do not submit.** Tap Cancel. | Now each step runs on Gemini through Firebase AI Logic. Same session API, same structured outputs, and here, a Russian page. In Automatic mode, this is the fallback when the device model is missing or fails. |
| 8 | 1:45–2:00 | Mac: `Extension/Hybrid.swift`, highlight `session(_ engine:)` with `SystemLanguageModel` and `geminiLanguageModel`. | One switch in code: Apple's model on device, Gemini in the cloud, protected by App Check. |
| 9 | 2:00–2:15 | Firestore console, collection `seeds`: a document with roles only (email, fullName). | Solved forms become anonymous recipes: field roles, never values. A Cloud Function checks them for personal data, so the next person needs zero model calls. |
| 10 | 2:15–2:30 | Hopla Chat: "Am I free on Friday after 16:00?", then the answer card. | Hopla also knows your day. Ask about your calendar, and it answers on device. |
| 11 | 2:30–2:40 | Mac Safari: the same panel on a form. | The same extension works in Safari on the Mac. |
| 12 | 2:40–2:50 | Title card: logo, "Private first. Cloud when needed. You press Submit." github.com/elcodabra/safari-agent | Hopla. Private first, cloud when needed, and you always press Submit. |

## Recording tips
- Record each shot as a separate clip, then join them in iMovie/CapCut. Trim the model wait so each shot fits its time.
- Record the voice-over separately (QuickTime → New Audio Recording), one take per shot, reading the right-hand column.
- If you narrate in a natural accent, keep the subtitles: the rules require English or English subtitles.
- YouTube: Public visibility. Upload `hopla.en.srt` under Subtitles → English.
