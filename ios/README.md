# iOS shell

A pack as a native iOS app: the static export `quizmill build` makes,
bundled inside a small Swift app and shown in a full-screen web view.
Nothing is fetched to start it, so it works offline from first launch;
progress lives in the web view's own storage on the device, and cloud
sync works exactly as it does in the browser.

No Mac needed: GitHub's macOS runners compile, sign and upload it.

| File | What |
|---|---|
| `App/AssetSchemeHandler.swift` | serves the bundled files at `app://localhost/`, one `index.html` per route like the static host the export expects |
| `App/WebViewController.swift` | the web view, plus what a browser tab gives for free: `confirm()` dialogs, downloads (to the share sheet), links that leave the app |
| `App/Web/boot.js`, `boot.css` | injected into every page: reports taps, moments (a verdict, a sticker, a finished round) and the page colour to the native side; removes page-isms (tap flash, text selection) and adds motion |
| `App/Feedback.swift` | what a moment feels like: haptics, synthesised chimes, native confetti |
| `preview.mjs` | the shell's web half in a headless browser at iPhone size — screenshots and the native message log, on any OS |
| `App/Updater.swift` | over-the-air web builds: fetches the server's manifest, downloads only the files whose hash changed, verifies each, and serves the new build from the next launch |
| `manifest.mjs` | writes a build's `ota.json` (every file's SHA-256), and `--verify`s a deployed copy against it |
| `App/SmokeTest.swift` | debug builds only: walks routes in the simulator and writes what it saw, for CI |
| `prepare.mjs` | stages a built app into `Generated/` — the web files, the 1024px icon rasterised from the pack's own icon, the launch colour |
| `project.yml` | [XcodeGen](https://github.com/yonaskolb/XcodeGen) spec; the `.xcodeproj` is generated, never committed |

## Over-the-air updates

The app is a web build inside a native shell, and the web build is the
part that changes — questions, screens, styling. With `ota_project` set,
`ios-pack.yml` publishes every web build to a Cloudflare Pages branch and
tells the app where; the app then checks at launch (and on returning to
the foreground), downloads only the files that changed, verifies each
against the manifest's SHA-256 and serves the new build from the next
launch — or on return from five minutes in the background, never under
a learner mid-question. A failed or partial download is discarded and
the app carries on with what it has.

`distribution: ota` runs only that publish step, on Linux: a content push
reaches installed apps with no app build, no Mac minutes and no cable.
Only a change to the shell itself (this directory) needs a new app.

An installed app keeps working offline on the build it has; an app
update that carries newer content than the last download wins.

## Previewing without a Mac

```
npm run build && node ios/preview.mjs out        # screenshots in ios/preview/
PREVIEW_SCHEME=dark PREVIEW_LOOK=poster node ios/preview.mjs out
```

Runs the built app with the same `boot.js` / `boot.css` the shell injects
and a fake native bridge, walks home → a round → both verdicts, and
prints what the native side would have been told. It cannot show the
native half (haptics, sound, confetti, the launch animation) — that is
what the simulator job is for.

## Workflows

- `ios-shell.yml` — on PRs touching `ios/`: builds the demo app into the
  shell, runs it in the simulator and checks every route loaded its own
  page with no script errors. No secrets.
- `ios-pack.yml` — reusable, called from a pack repo: builds the pack,
  signs it and uploads to TestFlight.

## Two ways onto a phone

| | Free Apple ID (sideload) | Developer Program (TestFlight) |
|---|---|---|
| Cost | free | $99 / year |
| Workflow input | `distribution: ipa` | `distribution: testflight` (default) |
| Install | a sideloading tool on a computer, phone on USB | the TestFlight app |
| Lasts | 7 days, then re-sign (progress is kept) | 90 days per build |
| Other people | no — each device signs for itself | up to 10,000 testers |

### Sideloading with a free Apple ID

`distribution: ipa` needs no secrets: the run leaves an unsigned `.ipa`
as the `ios-ipa` artifact (`gh run download <run> -n ios-ipa`). A
sideloading tool signs it with your own Apple ID's free "personal team"
and installs it over USB — on Linux, [Impactor](https://github.com/khcrysalis/impactor)
(Flatpak) or [iloader](https://github.com/nab138/iloader), which installs
SideStore so later refreshes happen on the phone itself. On the phone:
Settings → Privacy & Security → Developer Mode on, and after the first
install, Settings → General → VPN & Device Management → trust your Apple ID.

Apple's limits for free signing: the app stops opening 7 days after it
was signed (re-sign to carry on; installing over the top keeps the
progress), and three such apps per device.

## Shipping a pack to TestFlight

One-time, on the Apple side (needs an Apple Developer Program membership):

1. **Bundle id**: pick one, e.g. `dev.quizmill.my-pack`.
   [Identifiers](https://developer.apple.com/account/resources/identifiers/list)
   → **+** → App IDs → App → that bundle id, no capabilities.
2. **App record**: [App Store Connect → Apps](https://appstoreconnect.apple.com/apps)
   → **+** → New App → iOS, the name, that bundle id, any SKU. Apple has
   no API for this step.
3. **API key**: Users and Access → Integrations → App Store Connect API →
   **+**, role **Admin** (cloud-managed signing is refused for lesser
   roles). Download the `.p8` — it is offered once.
4. **Repo secrets** in the pack repo:

   ```
   gh secret set ASC_KEY_ID      -b <key id>
   gh secret set ASC_ISSUER_ID   -b <issuer id, above the key list>
   gh secret set ASC_KEY_P8      < AuthKey_<key id>.p8
   gh secret set APPLE_TEAM_ID   -b <team id, from Membership details>
   ```

5. **Testers**: TestFlight → Internal Testing → a group with yourself in
   it and automatic distribution on; every upload then reaches the
   TestFlight app on its own.

Then a workflow in the pack repo:

```yaml
name: iOS
on: workflow_dispatch
jobs:
  ios:
    uses: quizmill/quizmill/.github/workflows/ios-pack.yml@main
    with:
      app: my-pack-app            # <pack-id>-app
      bundle_id: dev.quizmill.my-pack
      sync_url: https://sync.quizmill.dev
    secrets: inherit
```

No certificate or provisioning profile is stored anywhere: the export
step signs with a cloud-managed distribution certificate through the API
key. The build number is the UTC minute of the run, so every upload is
newer than the last.

## The icon

`prepare.mjs` draws the app's `icon-maskable.svg` (full-bleed; iOS cuts
its own rounded square) at 1024px. A pack without its own
`assets/icon.svg` gets its initials on its theme colour, the same icon
the installed web app has.

## Trying it locally (on a Mac)

```
npm run build
cd ios && npm ci && node prepare.mjs ../out
IOS_APP_NAME=Demo IOS_BUNDLE_ID=dev.quizmill.demo IOS_VERSION=0.0.0 IOS_BUILD=1 IOS_TEAM_ID= xcodegen generate
open QuizmillApp.xcodeproj
```
