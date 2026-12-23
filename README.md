# Phone Pen for LearnHarness

Draw an answer on your phone instead of with the mouse or trackpad.

Phone Pen adds a **Draw with your phone** button to teaching and practice sessions. It opens a side panel with a QR code. Scan it with your phone, sketch in the phone's browser, and the drawing appears live in the panel. Press **Insert** and the drawing is attached, as a PNG image, to the next thing you send in that session: a message, your working, or an answer.

> **Who makes this.** Phone Pen is made by the maker of [RemoteDraw](https://remotedraw.com), the hosted drawing-input service it depends on. It is not an independent community project and not part of LearnHarness. It exists because learners reported that drawing with a mouse or trackpad works poorly (LearnHarness issues #479 and #917).

> **Status.** Version 0.1.1 is a prototype. On 23 December 2026 the whole route was tested once: a new free RemoteDraw account, its first API key, and a drawing from one real phone (an iPhone 12 mini, Safari) attached to a message. That is one run on one computer with one phone, not a compatibility claim. See "What has and has not been tested".

> **New in 0.1.1.** The panel and the settings page link to the page where you create a RemoteDraw account and key, with shorter steps. The label RemoteDraw receives for a phone session now starts with Phone Pen's version. How sessions start, end and are charged did not change, and your saved key and settings are kept.

## How it works

1. In a session, press **Draw with your phone** in the top bar. The Phone Pen panel opens on the right.
2. Press the button in the panel and scan the QR code with your phone. The phone opens an ordinary web page; there is no app to install.
3. Draw on the phone. The panel shows the drawing as you go.
4. Press **Insert drawing** under the drawing. The drawing moves to **Ready to send** in the panel, and the top-bar button shows how many drawings are waiting. (The pill with your phone's name above the drawing has the same action as an icon, next to Undo, Clear and End; it opens when you point at it.)
5. Send your message or answer as usual. The drawing goes with it. Until then you can remove it with **Remove**; a removed drawing is never sent.

One phone session can be used for several drawings: draw again and press Insert drawing again. After each insert Phone Pen clears the board, on the phone too, so the next image holds only the new drawing. If you were still drawing while the image was made, the board is left as it is and the panel says so; press Clear (in the pill) before the next drawing in that case. Up to 4 drawings can wait at once.

Phone Pen attaches drawings the same way the built-in Drawing Pad does: it only adds an image to your own submission. Your text, selected options, confidence and any other plugin's answer data are passed through unchanged.

## Set up once: your own RemoteDraw account and key

Phone Pen does not include an account; it uses your own. You do this once, on your computer:

1. Open **[Create account and key](https://remotedraw.com/sign-up?redirect_url=%2Fapi%2Fkeys)**. The same link is in the Phone Pen panel and on its settings page. Sign up, or choose **Sign in** there if you already have an account. You then arrive on RemoteDraw's **API keys** page.
2. Press **Create your first key** (**Create key** if you already have one), give it any name, leave the other choices as they are, and copy the key. It starts with `rd_sk_` and RemoteDraw shows it only once. That page is written for developers; you can skip what it says about projects, the command line and `.env` files.
3. In LearnHarness, open **Settings → Phone Pen**, paste the key and press **Save key**.

Without a key the panel shows these steps and does nothing else.

## What it costs

These are RemoteDraw's prices, charged by RemoteDraw to your own account. Phone Pen itself costs nothing.

- **Free tier:** 10 sessions per month, no card needed. A free session lasts at most 30 minutes and 500 strokes, with one phone.
- **Paid:** $0.25 per session-hour from a prepaid wallet (top up from $5), with a minimum of $0.10 per paid session. Prices exclude tax. A paid session is charged for as long as it is open, also while nobody draws, until you end it or it reaches the cap. Every paid session you start costs at least the minimum; Phone Pen does not limit how many you start.

Phone Pen starts **free sessions only** unless you change this in its settings. If you allow paid wallet sessions, a spending cap per session always applies (between $0.10 and $5.00; the settings page starts at $0.25); Phone Pen passes it to RemoteDraw as that session's hard limit. When the free sessions are used up or the wallet is empty, Phone Pen stops and tells you in plain words; it never switches to paid sessions on its own.

A session is counted when you start it, not per drawing, and it counts even if you end it right away. Closing and reopening the panel keeps the same session. Closing the panel or leaving the page does not end a session at once: RemoteDraw ends a session that nobody is watching after two minutes. To end it immediately, press **End phone session** under the drawing, once your phone is connected. The panel then says that the phone session has ended. If that request does not reach RemoteDraw, for example because your internet connection dropped, RemoteDraw ends the session by itself after about two minutes. Drawings under Ready to send stay there until you send or remove them.

The free tier allows one open session at a time. If you reload the LearnHarness window while a phone session is open, that session is still open on RemoteDraw's side for about two minutes, and a new one is refused until then; Phone Pen says so and shows a **Try again** button, which asks RemoteDraw again with one press. The same button appears whenever a session could not start or was stopped. After **End phone session** a new session can start at once, and it counts as another one of the ten.

## What leaves your computer, and what stays

**Sent to RemoteDraw's hosted service (`api.remotedraw.com`):**

- The strokes you draw on the phone. The phone sends them to RemoteDraw (the phone page is served from `app.remotedraw.com`) and the panel reads them from RemoteDraw. This is how the drawing gets from the phone to your computer; there is no direct phone-to-computer connection.
- Your API key, from LearnHarness's local server to RemoteDraw, to start and end sessions.
- A random identifier created for this installation, a label per LearnHarness window and session (Phone Pen's version followed by random characters, such as `lh-0-1-1-…`), your free/paid choice and, for a paid session, the spending cap.
- What any web request reveals, such as your IP address, and whatever your phone's browser reports about the device.

The **Create account and key** link opens remotedraw.com in your browser when you press it. Phone Pen adds nothing about you or your computer to that address.

Phone Pen makes no claim about how RemoteDraw stores or protects this data; read RemoteDraw's own terms and privacy information before using it for anything sensitive.

**Stays on your computer, as far as Phone Pen is concerned:**

- Your lessons, questions, transcript, typed answers and LearnHarness session identifiers. Phone Pen does not send them anywhere. (LearnHarness itself sends lesson content and answers to the AI provider you use.)
- The API key at rest: it is saved in `credentials.json` in the plugin's data folder, on the computer that runs LearnHarness. (If you open LearnHarness from another device, the key you paste travels over that connection to this computer.) It is never sent to the LearnHarness window, never shown again after saving, and never written to logs. This file is plain text protected by file permissions, not an encrypted vault.
- The inserted drawing. The PNG is produced in the LearnHarness window from the strokes it received and is kept in memory until you send or remove it. (For content it cannot render itself, the RemoteDraw component can ask RemoteDraw to render the image.) After you send it, the image is part of your LearnHarness session like any other attached image, and it goes to whichever AI model your session uses.

## Limits you should know about

- One phone per session on the free tier.
- The RemoteDraw components are large: about 0.9 MB of JavaScript (about 300 KB compressed) is loaded the first time you open the panel with a key saved. Nothing of that loads before.
- You need an internet connection on both the computer and the phone.
- Waiting drawings live in the window's memory. Reloading the window or restarting LearnHarness discards drawings you have not sent yet.
- A drawing alone can be sent as a message, as working, or as a written answer. For a multiple-choice question you still have to choose an option; the drawing is attached to that answer.
- Your AI model must accept images. LearnHarness refuses an image submission for a text-only model and keeps your input.
- This is not a signature tool. A drawing made with Phone Pen is not a verified or legally binding electronic signature.

## Install

Requires LearnHarness 0.9.2 or newer. Plugins are trusted local code: install only what you trust.

**From the community catalog:** **Settings → Community plugins → Browse**, with Restricted mode off. LearnHarness verifies the package and leaves the plugin disabled until you enable it.

**From a release ZIP:** download `remotedraw-phone-pen-<version>.zip` from this repository's Releases page and extract it so that the files sit in `<plugins-directory>/remotedraw-phone-pen/dist/` (`manifest.json` directly inside `dist/`, no extra folder level). `<plugins-directory>` is shown in **Settings → Community plugins** (exit Restricted mode first). Refresh the list, enable **Phone Pen**, then add your API key in **Settings → Phone Pen**.

**From source:**

```sh
git clone https://github.com/AxioSozo/learnharness-phone-pen.git "<plugins-directory>/remotedraw-phone-pen"
cd "<plugins-directory>/remotedraw-phone-pen"
# Copy the type-only plugin SDK from LearnHarness's authoring skill
# (Settings → Community plugins → Download authoring skill, folder types/) into .sdk/ first.
# Phone Pen 0.1.1 was built against the SDK of LearnHarness 0.9.2; npm ci may refuse a later SDK with other dependencies.
npm ci --ignore-scripts
npm run build
```

The folder name must be `remotedraw-phone-pen`.

### Update, roll back, remove

- **Update:** end an open phone session first, replace the contents of `dist/` with the new release and restart LearnHarness. Keep the sibling `data/` folder; it holds your key and settings. A catalog install can be updated from Settings instead.
- **Roll back:** put the previous release's files back in `dist/` and restart. Versions 0.1.0 and 0.1.1 write the same settings format (version 1), so you can go back and keep your key; a build that does not understand a newer format refuses to start instead of rewriting it.
- **Remove:** press **Remove key** in **Settings → Phone Pen** first, then disable Phone Pen in **Settings → Community plugins**. If you installed it from the catalog, press **Uninstall** there. LearnHarness keeps a plugin's `data/` folder when it uninstalls the plugin, so without that first step your saved key (`data/credentials.json`) stays on disk. If you installed it by hand, or to remove everything, delete the whole folder `<plugins-directory>/remotedraw-phone-pen/` once the plugin is disabled; deleting only `dist/` leaves Phone Pen in the list as an error entry. Nothing else on your computer is changed by Phone Pen. An open phone session ends on RemoteDraw's side within about two minutes; your RemoteDraw account and key stay as they are until you change them at RemoteDraw.

## What Phone Pen can do on your computer

LearnHarness plugins are not sandboxed: a plugin's backend runs with the same rights as LearnHarness itself. This is what Phone Pen actually does with that, and you can check it in `src/` (about 980 lines):

| Area | What Phone Pen does |
| --- | --- |
| Files | Reads and writes only two files in its own `data/` folder: `credentials.json` (your key) and `settings.json` (free or paid, spending cap, a random installation identifier and, for development only, an optional `devApiBaseUrl`). Both are written with owner-only permissions (on macOS and Linux; Windows does not apply these and has not been tested) |
| Network, from the LearnHarness server | HTTPS requests to `api.remotedraw.com` to start and end a phone session. Nothing else, unless a developer override is set (see Development) |
| Network, from the LearnHarness window | The RemoteDraw components talk to `api.remotedraw.com` while the panel has an open session. They are loaded from this package, not from the internet. The **Create account and key** link opens your browser only when you press it |
| Your lessons and answers | Phone Pen adds an image to a submission you send. It does not read, store or send your text, transcripts or learning records |
| LearnHarness itself | One top-bar action, one side panel, one settings page, one submission interceptor. It registers no agent tools, changes no prompts and makes no model calls |
| Logs and telemetry | None. Phone Pen does not log and has no analytics |

## Development

```sh
npm run typecheck   # against the LearnHarness plugin SDK types in .sdk/
npm test            # unit tests; the backend runs against a local HTTP stand-in
npm run build       # writes dist/ only
```

For development, set the environment variable `REMOTEDRAW_API_BASE_URL` on the LearnHarness server to point Phone Pen at another RemoteDraw address (https, or http on this computer). The field `devApiBaseUrl` in `data/settings.json` does the same when the variable is not set. Either way your API key is then sent to that address instead of RemoteDraw, so never set one you do not control; the panel shows a "Developer override" note while it is active. The unit tests never call the real service.

`package-lock.json` lists many packages that only the type-only LearnHarness SDK asks for (among them AI provider SDKs). None of them is in the built package; `THIRD-PARTY.md` lists what is. `npm run build` writes `dist/`; the release ZIP is the contents of that folder.

## Screenshots

From the test run of 23 December 2026 on LearnHarness 0.9.3, with a made-up lesson and a made-up stroke.

| | |
|---|---|
| ![The panel before a key is saved](docs/screenshots/1-panel-without-key.png) | ![Phone Pen settings](docs/screenshots/2-settings.png) |
| ![A stroke drawn on the phone](docs/screenshots/3-drawing-on-the-phone.png) | ![The same stroke in the LearnHarness panel](docs/screenshots/4-stroke-in-the-panel.png) |
| ![The drawing waiting under Ready to send](docs/screenshots/5-ready-to-send.png) | |

## What has and has not been tested

The tests of 0.1.1 ran on two Macs with throwaway profiles, on LearnHarness's own production server (built from its release tag; the same server its desktop app contains) in a headless Chrome. The phone was driven by test software, not by a person's finger.

**The whole route once, on 23 December 2026** (Phone Pen 0.1.1 installed by hand from its ZIP, LearnHarness 0.9.3, an iPhone 12 mini with Safari, the hosted RemoteDraw service):

- *Account and key.* Starting at the address behind **Create account and key**, a new free account was made with an email address and a password. The confirmation code arrived by email, no card was asked for, and sign-up ended on RemoteDraw's API keys page, where the first key was made. This was done in a separate browser. In LearnHarness itself, the link in the panel opened the real sign-up page in a new tab.
- *Phone session.* The key was entered and saved on the settings page. One free session was started with the button, its link was opened on the phone, and the panel showed the phone as connected. The link was opened directly; **the QR code was not scanned with the camera.**
- *Drawing.* One made-up stroke drawn on the phone appeared in the panel. Insert put a PNG of it under Ready to send and emptied the board, the PNG went out with the next message, and End phone session was confirmed in the panel and on the phone. RemoteDraw's own usage page then showed 1 of 10 free sessions used and nothing charged.
- *Network.* The LearnHarness window and server reached no host other than this computer and `api.remotedraw.com`. The sign-up page, which opens in its own tab, and the phone's own traffic were not watched. The phone reached the internet through the computer it was plugged into; the page it opens is served from `app.remotedraw.com`.

**Without a phone, on LearnHarness 0.9.2 and 0.9.3, on 23 December 2026** (the release ZIP, with a local stand-in for the RemoteDraw service):

- LearnHarness's own package check, a manual install, enabling, restart, disabling, and deleting `dist/` by hand (which leaves the error entry described above). Also an update from the published 0.1.0 to 0.1.1, back to 0.1.0 and forward again, each time with the key and settings kept.
- The top-bar button in teaching and practice sessions, the panel without a key in a light and a dark theme, the link by keyboard, saving the key, the free/paid setting, the QR code appearing after the stand-in grants a session, a generated PNG being attached to a message, and the "free sessions used up" message.
- Types against the LearnHarness plugin SDK, and unit tests for attaching a drawing to every kind of submission, storing the key, turning service errors into plain messages, the session label, and the panel's behaviour around a session.

**Done with 0.1.0 between 17 and 19 December 2026, on LearnHarness 0.9.2 in development mode, and not repeated.** The code that starts sessions, handles drawings and talks to RemoteDraw did not change since then, apart from the session label:

- One paid wallet session with the lowest cap ($0.10) on the hosted service, with the same phone.
- Against a local RemoteDraw development sandbox with a simulated phone (a second browser window with touch input): a second drawing in the same session holds only the second stroke, a refused session (one free session at a time) is explained in plain words, and one press on Try again starts a new session once the old one is gone. The harness for that run depends on RemoteDraw's own development setup and is not part of this repository.

**Not tested:**

- Scanning the QR code with a phone camera, a phone on Wi-Fi or mobile data, Android, and other phones or browsers.
- Signing up with Apple, GitHub, Google or Microsoft instead of an email address.
- What RemoteDraw charged for the paid session. The session was requested with the $0.10 cap and worked; the account's balance was not inspected.
- The hosted service's refusals (monthly free limit reached, empty wallet). Those messages are matched to what the development sandbox answered on 17 December 2026 and to the error codes in RemoteDraw's published packages. One known weak spot: if RemoteDraw refuses something because the allowance of the current free session is used up, Phone Pen may describe it as this month's free sessions being used up.
- Installing or updating with the buttons in LearnHarness's community catalog.
- An AI model receiving the image. The test stops the message before any model is called.
- The packaged desktop app, Windows and Linux, and LearnHarness releases other than 0.9.2 and 0.9.3.

## Security notes

- The API key is stored as plain text in `data/credentials.json`. On macOS and Linux, Phone Pen makes that file readable only by your user account; Windows does not apply this. Anyone who can read your files can read the key. Revoke it at RemoteDraw if in doubt.
- `npm audit` on this repository reports a known issue in `zod` (GHSA-mrhx-c7xc-m3w5), a dependency of `@remotedraw/protocol`. It shows as five entries: zod and the four RemoteDraw packages that depend on it. Phone Pen never calls zod, the build keeps it out of both bundles and fails if that changes, and the RemoteDraw components shipped in `assets/` do not contain it either. The built package is therefore not affected.
- To report a security problem in Phone Pen, use this repository's private vulnerability reporting (Security → Report a vulnerability), not a public issue.

## Problems and questions

Open an issue in this repository. For a problem with the RemoteDraw service or your RemoteDraw account, use RemoteDraw's own support. Do not post an API key anywhere; if a key has been exposed, revoke it at RemoteDraw and create a new one.

## License

Copyright (C) 2026 AxioSozo Services B.V.

Source code: <https://github.com/AxioSozo/learnharness-phone-pen>

Phone Pen is licensed under the GNU Affero General Public License, version 3 only (`LICENSE`). Parts of it are adapted from LearnHarness's Drawing Pad plugin, which is under the same license. The bundled components and their licenses are listed in `THIRD-PARTY.md`.

Phone Pen is not affiliated with or endorsed by LearnHarness.
