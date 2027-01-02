# Setup

## Connect a Firebase project

Everything fits the free Spark plan.

1. [Create a Firebase project](https://console.firebase.google.com/). Turn on Google sign-in under
   Authentication, and create a Firestore database: Standard edition, production mode, named
   `(default)`.
2. In the project settings, add a web app and copy its `firebaseConfig`.
3. In the same project in Google Cloud, [create an OAuth client](https://console.cloud.google.com/auth/clients)
   of the type "Desktop app" and download its JSON.
4. [Create a service account](https://console.cloud.google.com/iam-admin/serviceaccounts) with the
   roles Firebase Hosting Admin, Firebase Rules Admin, Cloud Datastore Index Admin, Service Usage
   Consumer and API Keys Viewer. Create a JSON key for it.
5. Add these secrets to the GitHub repository, under Settings, Secrets and variables, Actions:

| Secret                     | Value                                   |
| -------------------------- | --------------------------------------- |
| `FIREBASE_WEB_CONFIG`      | The `firebaseConfig` block, as copied   |
| `GOOGLE_DESKTOP_CLIENT`    | The OAuth client's JSON                 |
| `FIREBASE_SERVICE_ACCOUNT` | The service account's JSON              |
| `ALLOWED_EMAIL`            | The one Google address that may sign in |

The console may show the `apiKey` as dots. Reveal it before copying: a release checks the key and stops
if it does not work.

None of these belong in the repository. The web settings and the desktop client end up inside the
published apps, which Google expects; the access rules are what protects the data.

## Identify videos

Identification needs two things of your own, which the Identification page of the Windows app asks for:

1. [Claude Code](https://code.claude.com/docs/en/setup), installed on the PC that scans and signed in
   to once. Without a Claude plan, use an API key from the Claude Console instead.
2. A free TMDB key. Read [TMDB's terms](https://www.themoviedb.org/api-terms-of-use) first, and then
   [create the key](https://www.themoviedb.org/settings/api).

A TheTVDB key is optional, and gives series a better list of episodes where TMDB and TVmaze lack some.
[Create it](https://thetvdb.com/api-information/signup) with the model "Negotiated Contract". TheTVDB
decides whether it is free. A key for "End-User Subscriptions" needs a paid PIN and does not work.

An OMDb key is optional and free, and adds scores, awards and box office. Read
[OMDb's terms](https://www.omdbapi.com/legal.htm) first, then
[create the key](https://www.omdbapi.com/apikey.aspx) with the type "FREE" and open the link in the e-mail.

A YouTube key is optional. It shows the titles and dates of all videos of a web series, and finds trailers
that TMDB lacks.
[Turn on YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) in a
Google Cloud project, such as the one behind Firebase. Then
[create an API key](https://console.cloud.google.com/apis/credentials) and restrict it to that API. Leave
the application restrictions at "None", because the Windows app has no fixed address.

## Develop

You need Node 24.12 or newer. The database tests also need Java 25, and the Windows app needs
[Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run check           # format, lint, types, versions
npm test                # unit tests
```

The remaining tests use local Firebase emulators and a made-up address:

```sh
export ALLOWED_EMAIL=owner@example.com VLM_EMULATORS=1
node scripts/render-rules.ts
npm run test:rules      # who can read and write what
npm run build:web
npm run build:windows-ui
npm run test:e2e        # the website at desktop and phone sizes, and scanning real folders
```

The browser tests start the emulators again for each project, because the Firestore emulator never frees
the memory of what was deleted. In one run of them all it fills up, and the last tests then fail.

`npm run build:windows` builds the Windows installer, and `cargo test` in `apps/windows/src-tauri`
tests its native part. One of those tests needs ffmpeg. `cargo test -- --ignored`
opens a browser and presses a key in it, so leave the PC alone meanwhile. The tests of the installed app, with a real MPC, run on GitHub: the Windows
job in `.github/workflows/ci.yml` shows how. `npm run dev` starts the website with live reload.

`node scripts/accuracy.ts` asks your own Claude Code about 200 difficult file names and compares the
answers with the targets in the roadmap. It uses your Claude plan, so it does not run on GitHub. Run it
after changing the instructions for Claude or the model.
