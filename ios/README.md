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
| `App/SmokeTest.swift` | debug builds only: walks routes in the simulator and writes what it saw, for CI |
| `prepare.mjs` | stages a built app into `Generated/` — the web files, the 1024px icon rasterised from the pack's own icon, the launch colour |
| `project.yml` | [XcodeGen](https://github.com/yonaskolb/XcodeGen) spec; the `.xcodeproj` is generated, never committed |

## Workflows

- `ios-shell.yml` — on PRs touching `ios/`: builds the demo app into the
  shell, runs it in the simulator and checks every route loaded its own
  page with no script errors. No secrets.
- `ios-pack.yml` — reusable, called from a pack repo: builds the pack,
  signs it and uploads to TestFlight.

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
