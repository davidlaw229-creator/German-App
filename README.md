# Deutsch Tutor

A 30-minute spoken German lesson every day, on your phone. Speak English, German or both — there is no language switch. Powered by the Gemini Live API (`gemini-3.8-live`, set in `src/config.ts`).

**App:** https://davidlaw229-creator.github.io/German-App/

## Phone setup (once)

1. **Get a key:** open aistudio.google.com → *Get API key* → *Create API key*. Copy it.
2. **Restrict the key:** open console.cloud.google.com → *APIs & Services* → *Credentials* → tap your key → *API restrictions* → *Restrict key* → tick only **Generative Language API** → *Save*.
3. **Spending limit:** if you turn on billing, go to console.cloud.google.com → *Billing* → *Budgets & alerts* → *Create budget* (e.g. $10/month, with alerts). AI Studio also shows a spend cap under *Usage & billing* where offered.
4. **Open the app** in Safari (iPhone) or Chrome (Android), tap **Settings**, paste the key, tap **Save key**. It stays in that browser only and is sent only to Google.
5. **Install:** iPhone: Share → *Add to Home Screen*. Android Chrome: ⋮ → *Install app*.
6. Tap **Lesson → Start** and allow the microphone.

## Using it

- **Start / End**, a countdown and the current part. Tick *Short lesson* for 10 minutes.
- **Slower, Again, In English, Next, Wrap up**: tap them or just say them. **Restart** saves the lesson and starts a new one.
- **42 fixed lessons.** Tap **Lesson N** at the top left to pick one (default: the next one). Each lesson has a set word list, and the app refuses to save or show words outside it. Every seventh lesson is review only. During a lesson, tap the **part name** to jump to any part.
- **Progress** lists every lesson with its words; open one to see them or repeat it.
- Interrupt the tutor any time; it stops at once. If it cuts you off while you think, raise *Pause before my turn ends* in Settings.
- Noisy room, or every sound taken as an answer? On the Lesson screen tap *✋ Hold to talk* (before or during a lesson): the tutor then hears you only while you hold the blue button. *🎙 Hands-free* switches back. *Ignore background noise* in Settings is on by default.
- A call or app switch pauses the lesson; tap **Resume**.
- **Progress** also shows weak items and history; *Export to Markdown*.
- **Settings → Back up to file** once a week (the app reminds you). Backups never contain the key.

## How it works

- Static TypeScript app, no server, no runtime dependencies, no analytics. A Content-Security-Policy only allows connections to Google.
- Your key is used only in a request header to mint a short-lived, single-use token; the voice WebSocket uses the token, so the key never appears in a URL.
- The app owns the clock (Review 7 / New 8 / Role-play 10 / Wrap-up 5; short: 2 / 4 / 4; lesson 1 skips review; every 7th lesson is a progress check) and the memory (IndexedDB, spaced repetition; a miss returns next lesson).
- Long lessons survive the ~10-minute connection limit with session resumption and context compression; if resuming fails, a fresh session starts from the saved lesson state.

## Changing the lessons

All lessons, words and role-play scenes are in `src/lesson/curriculum.ts`. Keep every seventh lesson empty of new words.

## Development

`npm test` (unit tests), `npm run build` (type-check, build, scan for keys/third-party hosts), `node e2e/run.mjs` (browser test with fake mic and fake Gemini server, needs `npx vite preview`). Every push to `main` tests and deploys to GitHub Pages.
