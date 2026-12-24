# Releases

How each Linky and Fazole target ships, what you do for it, and how to recover when a run fails.

| Target                                                                | Ships                                  | You do                                |
| --------------------------------------------------------------------- | -------------------------------------- | ------------------------------------- |
| Nightly `nightly.app.linky.fit`                                       | every push to `main`                   | nothing                               |
| Linky macOS Nightly DMG                                               | shell changes on `main` after CI       | [automatic](#nightly-desktop-updates) |
| Fazole nightly                                                        | every push to `main`                   | nothing                               |
| Linky app: `app.linky.fit`, macOS DMG                                 | a new version merged to `main`         | [release PR](#linky-app)              |
| Fazole app                                                            | a new version merged to `main`         | [release PR](#fazole-app)             |
| Linky Play open testing, TestFlight, APK and Zapstore                  | a new version merged to `main`         | [release PR](#linky-app)              |
| Linky production OTA                                                  | manual dispatch on `main`              | [run workflow](#phone-app-updates)     |
| Linky phone nightly OTA                                               | compatible pushes to `main` after CI   | [enable once](#nightly-phone-updates) |
| Linky local phone OTA                                                 | a manual run                           | [`bun run ota`](#phone-app-updates)   |
| Site `linky.fit`, site `fazole.fit`                                   | every push to `main`, after its checks | nothing                               |
| Push server `push.linky.fit`                                          | a manual run                           | [run Release · push](#push-server)    |
| npm `@linky-fit/linkshu`, `@linky-fit/linkstr`, `@linky-fit/linkauth` | a `packages-v*` tag                    | [version PR and tag](#npm-packages)   |

The desktop shell defaults to Production. Users can [switch to Nightly](../apps/desktop/README.md#switch-channels) for both the hosted app and desktop updates.

## CI gates every release

`ci.yml` has six checks: `lint` (typecheck, ESLint and Prettier for the whole repo), `unit-tests` (every workspace), `linkshu-integration`, `npm-packages`, `app-e2e` (the suite of `apps/linky/e2e` on the web build, split over six runners) and `site-e2e`. Pushes to `main` and `hotfix/**` run all six. Pull requests and merge-queue groups skip the jobs their change cannot affect: anything outside `apps/` runs all six, `apps/linky` or `apps/linky-site` adds the two e2e suites to `lint` and `unit-tests`, and any other app runs only `lint` and `unit-tests`. The `main` ruleset merges through a merge queue and requires `ci-ok`, which fails if any job that ran failed.

Release workflows run no tests. They ship a commit only after `.github/actions/require-ci` confirms that all six checks succeeded on it, so a release always ships code its CI run tested. It waits up to 45 minutes for checks that are still running or not yet started, and fails as soon as one fails.

## Journey tests

No workflow clicks through the apps the way a user does. Before a Linky or Fazole release, run the journey tests by hand: `bun run journey up` starts a local stack with this checkout's apps, the last releases beside them and every backend, and agents test on it by the `journey-testing` skill. Nothing in CI or a release workflow waits for them.

## Linky app

A new Linky version on `main` releases the web app, macOS DMG, Android APK, Zapstore listing, Google Play open testing build and iOS TestFlight build. It never submits to App Review. Versions are CalVer `YY.M.MICRO`, with MICRO starting at 1 each month.

### Release

1. On a branch from `main`, summarize `[Unreleased]` in `apps/linky/CHANGELOG.md` under `## [<version>] - <date>`. Leave an empty `## [Unreleased]` above. Include `### en-US` then `### cs-CZ`, each at most 500 characters including line breaks.
2. Set `version` in `apps/linky/package.json` and the `apps/linky` entry of `bun.lock`, which `bun install` leaves alone. CI checks the two versions and the release notes.
3. Run the journey tests, open a PR and merge once checks pass. Google Play releases go only to open testing. Publishing a [production phone OTA](#phone-app-updates) takes a separate manual run.

After CI passes on the merged commit, **Release · linky** creates the `linky-v<version>` tag and latest GitHub release with the version's notes. The web job moves `linky-production` to the tag for Vercel to deploy to `app.linky.fit`. The desktop job uploads the macOS DMG. An already tagged version starts no new release.

Only an automatic release from `main` starts the following jobs. Each uses the commit CI tested. A newer release blocks late submissions.

- **TestFlight** builds the iOS production profile on EAS and submits that build ID to App Store Connect without a changelog. A separate job waits for Apple to process that exact build, then sets English and Czech What to Test notes through the App Store Connect API. Manage tester groups and external beta review in App Store Connect.
- **Android** runs both Gradle tasks in one EAS production build so the AAB and APK use the same version code and signing key. The workflow verifies the APK's signature, package, version and code before uploading `linky.apk` to the GitHub release. Zapstore uses the same file, localized notes and the English copy and Android screenshots in `zapstore.yaml` and `zapstore/`.
- **Google Play** uses the dedicated `play-release` submission profile to stage the AAB as an open testing draft on the `beta` track. A separate job adds both translations and publishes to open testers on that same track. It stops on a conflicting draft, staged rollout or higher version code. Google may still review an open testing release. Local `eas submit --profile production` retains its existing default track.

### One-time mobile setup

- **Expo** needs a repo `EXPO_TOKEN` that can build and submit, production environment variables and working remote credentials for both platforms. Keep the existing Android upload key. The APK certificate digest is pinned in `.github/linky/apk.sh`.
- **TestFlight notes** use an App Store Connect team API key with access to edit beta build localizations. Set `ASC_ISSUER_ID`, `ASC_KEY_ID` and `ASC_PRIVATE_KEY` (the full multiline contents of the downloaded `.p8` file) as secrets in the GitHub `Production` environment. If no secrets are set, it warns and leaves the notes for manual entry. A partial configuration fails the notes job.
- **Play Console** needs open testing set up for Linky, including the countries and regions where testers can join. In Users and permissions, grant **Release apps to testing tracks** to both the EAS submission account and the account in GitHub’s `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`. They can be the same account. Neither needs production release permission for this workflow.
- **Production OTA** needs a `production-ota` GitHub environment restricted to `main`, with an `EOO_TOKEN` allowed to publish to the production branch and `OTA_SIGNING_KEY` matching the embedded certificate. Keep signing secrets out of the export job.
- **Zapstore** needs `ZAPSTORE_NSEC` in the `zapstore` GitHub environment and an active ownership proof for the APK certificate and the public key in `zapstore.yaml`. Check with `zsp check zapstore.yaml -s /path/to/linky.apk`. Renew the proof before 2028-10-30. To refresh only the Zapstore listing, merge the metadata and artwork to `main`, then run **Linky Zapstore listing** from `main` with the SHA-256 of the APK already on Zapstore. The workflow checks the GitHub APK against that hash and the published version code, then republishes the same release with the updated listing. Changes go live immediately.

### Phone app updates

Store builds fetch signed updates from [xprem](https://github.com/kaladivo/xprem) at `ota.linky.fit`. Store builds start on `production`. On Android and eligible development installs, users can confirm the Nightly warning or switch back to Production in Settings → Advanced → Over-the-air updates. Changing channels starts a check immediately. The running version and commit stay the same until a compatible update loads on restart. The running channel comes from the signed manifest’s branch, or the embedded app config for the built-in bundle. Both channels use the production EAS environment and native fingerprint. Only the destination branch changes. In xprem, point each channel to its namesake branch and keep external signing enabled.

Check a production iOS build on macOS with `bun apps/linky/scripts/checkIosPrivacy.ts /path/to/Linky.app`. An unsigned local build needs its matching generated iOS project. Run it again on the signed export to check production APNs and the embedded entitlements.

App Store, TestFlight and alternative iOS marketplace installs stay on Production. App Store and TestFlight hide the over-the-air updates screen. Settings shows the running commit next to the version only when it differs from the bundled commit. Ship a new iOS binary to move existing installs off Nightly. The production app clears Expo’s saved channel override and uses a separate update cache scope before launch. An OTA alone cannot stop an older binary from loading a cached bundle or starting its launch check before JavaScript runs.

To publish a production OTA, open **Actions → Publish Linky production OTA → Run workflow**. Select `main` and enter the latest GitHub release tag (`linky-vYY.M.MICRO`). The workflow checks that the tag matches the app version and the commit is on `main` and passed CI. It exports that commit only for platforms whose fingerprints match their latest finished EAS store submission. A mismatch skips that platform.

Review any pending `production-ota` environment approvals. Before signing, the publisher checks that the release is still latest and the tag still points to the same commit. A compatible update can reach existing phones before either store finishes processing. To retry, rerun failed jobs in the OTA workflow.

For a local update or rollback, use `eoas` built from the fork, log in with `eas login` and set `EOO_TOKEN` to a Linky API token from xprem. From a clean checkout in `apps/linky` with `keys/private-key.pem` matching `certs/certificate.pem`, run the command for the desired branch and platform.

```bash
bun run ota publish production -m "<what changed>"
bun run ota rollback production --platform android
```

### Nightly desktop updates

**Nightly · desktop** runs independently of phone updates after successful push CI on the current head of `main`. On Linux it compares the bundled shell, assets, packaging config and Electron and builder versions against the fingerprint on the published DMG. An unchanged shell skips the macOS build. Web deployments continue independently.

The macOS job builds the tested commit with a `-nightly.<run number>` suffix. Only the publisher can write releases. It checks the head of `main` again, then uploads `linky-mac-arm64.dmg` to the rolling `desktop-nightly` prerelease. Its asset label carries the installed version and fingerprint. The updater compares build numbers even when the CalVer stays the same. Production continues to use GitHub’s latest release.

If publication fails, rerun the failed jobs for the current commit. A later successful CI run also retries any unpublished shell change. To roll back, revert the shell change on `main` so it receives a higher build number.

### Nightly phone updates

After CI succeeds on a push to `main`, **Nightly · linky** compares each platform's fingerprint with the latest finished EAS submission of a production store build for `fit.linky.app`. A submission can finish before the store makes it available. A mismatch skips that platform until a compatible build is submitted. The workflow never builds or submits binaries.

The export job runs Expo without signing credentials. On a separate runner the publisher uses a pinned version of the fork, checks that the commit is still at the head of `main`, verifies the manifest against the export and signs for `nightly` only. The run summary records skips or the commit, runtime and update ID. xprem skips identical uploads.

To enable this once, from the repository root:

1. Create a GitHub Actions environment named `nightly-ota` and restrict deployments to the `main` branch. Both channels trust the same key. Review changes to the workflow and `.github/ota/` as changes to production signing access.
2. Keep `EXPO_TOKEN` as a repository secret with access to Linky's EAS environment and submissions. Use a dedicated xprem token restricted to nightly where supported. Add the token and the raw OTA private key to the environment, then turn on the repository variable.

```bash
gh secret set EOO_TOKEN --env nightly-ota
gh secret set OTA_SIGNING_KEY --env nightly-ota < apps/linky/keys/private-key.pem
gh variable set LINKY_NIGHTLY_OTA --body true
```

The next successful push CI run starts publishing. To pick up a newly finished submission without a new push, rerun **Nightly · linky** for the current `main` commit.

To pause publishing, set `LINKY_NIGHTLY_OTA` to `false` and cancel pending and active runs. To return nightly phones to the embedded bundle, use a checkout matching the affected runtime and run `bun run ota rollback nightly --platform android` or its `ios` equivalent in `apps/linky`. This leaves the channel selection intact.

### When a run fails

- `CI` fails: nothing ships. Fix it on `main` or re-run the failed jobs; the release starts when `CI` passes.
- A job fails before `publish` creates the tag: re-run the failed jobs.
- A job fails after the tag exists: fix the cause outside the code (a secret, an environment, a store setting) and re-run the failed jobs. The tag can't move, so a code fix ships as a new version, through a [hotfix](#hotfix) if `main` isn't ready.
- If **Publish TestFlight notes** fails, check the key and the build’s processing status in App Store Connect, then rerun the failed job. It updates only changed translations and never resubmits the build.
- For native builds and submissions, use **Re-run failed jobs** on the original release run. The workflow reuses finished EAS builds for the release commit and skips completed submissions. A failed Play rollout can leave a draft. Resolve any conflicting rollout in Play Console before retrying.
- To republish the web and desktop builds after the run is gone, run `Release · linky` from the tag (Run workflow → Use workflow from → `linky-v<version>`). A run started from a branch never republishes an existing tag.

### Hotfix

1. Create `hotfix/<name>` from the release tag.
2. Commit the fix, bump `version` as in a release, and push the branch.
3. `CI` runs on the branch; once it passes, `release-linky.yml` ships web and desktop. For phones, merge a new version on `main`.
4. Cherry-pick the fix to `main`, or the next release drops it.

Don't open a PR from a hotfix branch; the push already runs `CI`, and a PR would run it twice.

A hotfix of `linky-v26.12.1` or an older tag, the Vite build of `apps/linky-app`, does not ship through this workflow: its tree has no `apps/linky/package.json` for `resolve` to read and no `scripts/extract-release-notes.sh`, and the Vercel project builds `apps/linky`. Ship the fix in a release from `main` instead. Shipping such a hotfix would take the version fallback to `apps/linky-app/package.json` and the notes fallback to `apps/native-shell/scripts/extract-release-notes.sh` back in `release-linky.yml`, the Vercel project's root directory set to `apps/linky-app` with its `VITE_*` variables for that deployment and back to `apps/linky` before the next release, and the Android build by hand from that tag's `apps/native-shell`.

### Rollback

Use Instant Rollback in the Vercel linky-app project. It lasts until the next release moves `linky-production`.

The Expo build routes with paths, the Vite build with `#` routes and serves nothing but its files. A tab of the Expo build that takes a Vite build's worker reloads at `/` when the server answers its path with 404, so a rollback from the Expo build to a Vite deployment lands on the app; a bookmark of an Expo path opened on a Vite deployment still gets its 404.

### The switch from the Vite build

`apps/linky/e2e/handover.spec.ts` rehearses the switch from the last Vite release, `linky-v26.12.1`, on one origin with service workers allowed. The released build holds a balance, a contact and a message that never reached the Evolu relay, an unclaimed token, a top-up the mint reports to it as unpaid, and a payment whose answer from the mint never arrives. The released build then applies this build's worker update as it does for users. This build must show the same identity and rows, sync them once the relay is back, credit the top-up once and settle the payment once, with no 404 of its own, no policy violation and no recovery reload. Finally a rollback from a deep path must land on the released build with the same data. CI's `app-e2e` builds the release with `scripts/release-web-build.sh` and runs the spec. Locally:

```bash
bun run e2e release linky-v26.12.1 <dir>
LINKY_E2E_RELEASE_DIST=<dir> bun run e2e e2e/handover.spec.ts
```

### Moving to Evolu 8

The first release on Evolu 8 moves each device's Evolu 7 database into Evolu 8 on its first start, then deletes it. It ships differently from other releases:

1. Before merging the change to `main`, move every Evolu relay Linky operates to `docker.io/evoluhq/relay:4.3.5` with `EVOLU_RELAY_MAX_OWNER_BYTES=100MiB`, keeping its volume on `/app/data`; the relay keeps `evolu-relay.db` as it is and serves Evolu 7 and Evolu 8 clients. The image runs as `node`, so `chown -R node:node` a volume that root wrote before starting it. Nightly deploys on that merge against the production relays.
2. The service worker keeps the normal update handshake (no `skipWaiting` on install), so open Evolu 7 tabs are not reloaded unasked. Single-tab fresh loads update automatically; multi-tab sessions show the update banner so users can finish any in-flight payment before tapping Update (which reloads sibling tabs via `SKIP_WAITING`). From Evolu 8 onward, sibling tabs also wait for in-flight wallet work to settle before reloading on `controllerchange`. If a new Evolu 8 tab opens while an Evolu 7 tab still holds the database, it shows a "close other tabs and reload" screen.
3. Don't roll `app.linky.fit` back to an Evolu 7 build. Any Evolu 8 writes that have not synced to a relay (or are local-only) will not be visible after a rollback: on a device with a stored app mnemonic, Evolu 7 starts with an empty database of the same owner and syncs back only what reached a relay (and the next Evolu 8 start moves it again); a session without one (`linky-anon`) gets a new owner from that build, and Evolu 8 leaves that database behind.
4. Fazole moves with its next release the same way, after the relays.

`apps/linky/e2e/evolu7-migration.spec.ts` runs the Evolu 7 build, then this one, on one browser profile. It takes that build's files from `LINKY_E2E_EVOLU7_DIST` and skips without them. Build them from the last Evolu 7 release, the Vite build of `linky-v26.11.4`, with that tag's own e2e Dockerfile and the `VITE_*` build arguments its `docker-compose.dev.yml` gives the `linky-app` service, pointed at the ports `scripts/e2e.sh` gives this checkout's stack (its `LINKY_E2E_*_PORT` variables), then copy them out of the image:

```bash
git archive linky-v26.11.4 | docker build -t linky-evolu7 -f docker/linky-app/Dockerfile \
  --build-arg VITE_E2E=1 --build-arg VITE_ALLOW_INSECURE_LOCALHOST_RELAYS=1 \
  --build-arg VITE_NOSTR_RELAYS=ws://localhost:<nostr port> \
  --build-arg VITE_EVOLU_SERVER_URLS=ws://localhost:<evolu port> \
  --build-arg VITE_MAIN_MINT_URL=http://localhost:<mint port> \
  --build-arg VITE_NPUB_CASH_SERVER_URL=http://localhost:<npub.cash port> \
  --build-arg VITE_NPUB_CASH_UPSTREAM_URL= --build-arg VITE_PUSH_SERVER_URL=http://localhost:8787 -
docker cp "$(docker create linky-evolu7)":/usr/share/nginx/html/. <dir>
LINKY_E2E_EVOLU7_DIST=<dir> bun run e2e e2e/evolu7-migration.spec.ts
```

Evolu 7 and Evolu 8 sync with each other, but an Evolu 7 device receives none of an owner's changes while one of them is stamped more than five minutes ahead of its clock, so ask users to update every device.

## Fazole app

The fazole app releases on its own, the same way as the [Linky app](#linky-app): its version is in `apps/fazole-app/package.json` and its notes in `apps/fazole-app/CHANGELOG.md`, and both stay apart from Linky's.

1. On a branch from `main`, move the `[Unreleased]` entries of `apps/fazole-app/CHANGELOG.md` under `## [<version>] - <date>`, `en-US` first, then `cs-CZ`, and leave an empty `## [Unreleased]` above.
2. Set `version` in `apps/fazole-app/package.json` and in the `apps/fazole-app` entry of `bun.lock`.
3. Open a PR and merge it once its checks pass.

When `CI` succeeds on the merged commit, `release-fazole.yml` confirms the six checks and, because `fazole-v<version>` has no tag yet, creates that tag and its GitHub release, then moves `fazole-production` to it and Vercel deploys it. A PR that bumps both apps releases both. Failures, hotfixes and republishing work as for the Linky app, with `fazole-v<version>` tags and `Release · fazole`. Rollback is Instant Rollback in the Vercel fazole-app project.

Every push to `main` deploys the fazole app's nightly, like Linky's.

## Nightly

Every push to `main` deploys to `nightly.app.linky.fit` right away, against production relays, Evolu servers, mints and the push server. Settings > Advanced shows `<last release> nightly (<sha>)`.

A nightly device writes to the same Evolu owner, Nostr relays and mints as prod devices for a whole release cycle, so whatever nightly writes must stay readable by the last release. Nightly is a separate origin with its own local storage: restore from the seed, and it joins the account as one more device.

## Sites

Every push to `main` builds them on Vercel, and each goes live once its Deployment Checks pass on that commit: `lint`, `unit-tests` and `site-e2e` for the Linky site, `lint` and `unit-tests` for the Fazole site. A failing check keeps the previous deployment live; the next passing push replaces it.

They ship ahead of the app, so their APIs must keep working with the last app release as well as with nightly.

## Push server

Actions → `Release · push` → Run workflow on `main`. From any other branch every job is skipped.

The run waits for `CI` on `main`'s head to finish and confirms its six checks, builds `ghcr.io/linky-fit/linky-push` as `:latest` and `sha-<commit>`, and deploys it over SSH, restarting only the `push` service. It fails unless the server reports the commit it built and `/health` answers. A failed run leaves the previous container running; fix the cause and run it again.

Like the site, the push server ships ahead of the app and must keep working with the last app release.

## npm packages

`@linky-fit/linkshu`, `@linky-fit/linkstr` and `@linky-fit/linkauth` share one SemVer version and publish together; [npm-releases.md](./npm-releases.md) has the details.

1. Set the same `version` in all three packages' `package.json` and in their `bun.lock` entries, and merge to `main`.
2. Tag the merged commit and push the tag:

   ```bash
   git fetch origin
   git tag packages-v<version> origin/main
   git push origin packages-v<version>
   ```

`release-npm.yml` waits for `CI` on the tagged commit, confirms its six checks and publishes the tarballs that commit's `CI` run built. If one package fails after the other published, re-run the failed jobs. Tags can't be moved or deleted and npm never reuses a version, so a release that can't be fixed by a re-run needs the next version.

## Vercel and GitHub setup

- Linky app project: production branch `linky-production` with domain `app.linky.fit` and no Deployment Checks, because `release-linky.yml` gates it. Custom Environment `nightly` tracks `main` with domain `nightly.app.linky.fit`, the same environment variables as Production and no Deployment Protection on its domain. With root directory `apps/linky` it deploys the Expo web build: `apps/linky/vercel.json` holds the build, the output directory, the headers, the rewrites and the functions of `apps/linky/api`, and the environment holds the `EXPO_PUBLIC_*` variables below.
- The Expo build's variables: `EXPO_PUBLIC_NOSTR_RELAYS`, `EXPO_PUBLIC_NOSTR_SEARCH_RELAYS`, `EXPO_PUBLIC_EVOLU_SERVER_URLS`, `EXPO_PUBLIC_MAIN_MINT_URL`, `EXPO_PUBLIC_PUSH_SERVER_URL`, `EXPO_PUBLIC_BLOSSOM_SERVER_URL`, `EXPO_PUBLIC_NPUB_CASH_SERVER_URL`, `EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL` and `EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB`. An optional `EXPO_PUBLIC_TURN_HOST` selects a test TURN server (default `turn.linky.fit`). The relay and sync variables set only a fresh origin's defaults; relay and Evolu server lists are user settings. Vercel builds with `bun run build:deploy` (a plain `bun run build` checks the same wherever Vercel sets `VERCEL`), which reads the target from `VERCEL_TARGET_ENV` (`production`, `preview`, or the custom environment's name, `nightly`) and fails without it, so the project needs access to System Environment Variables; the build also reads its commit from `VERCEL_GIT_COMMIT_SHA`. Every hosted build fails with `EXPO_PUBLIC_E2E`; a Production or nightly build also fails without a valid npub in `EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB`, with `EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS`, or when a `VITE_*` variable the Vite releases read is still set and its `EXPO_PUBLIC_*` twin is missing or holds another value (the push server's old names are `VITE_PUSH_SERVER_URL` and, before it, `VITE_NOTIFICATION_SERVER_URL`). The build log lists the relays, Evolu servers, mint, npub.cash servers, push and Blossom servers and operator npub the build ships. A preview may lack the operator's npub, which hides on-chain transfers.
- Linky site project: root directory `apps/linky-site`, Deployment Checks `lint`, `unit-tests` and `site-e2e`.
- Fazole app project: production branch `fazole-production` and no Deployment Checks, because `release-fazole.yml` gates it. Custom Environment `nightly` tracks `main` with domain `nightly.app.fazole.fit` and no Deployment Protection on its domain, like the Linky app's.
- Fazole site project: Deployment Checks `lint` and `unit-tests`.
- The `main` ruleset requires a merge queue and the status check `ci-ok`, without requiring branches to be up to date.
- The `linky-production` branch has a ruleset that restricts updates and deletions, with the `Linky releases` GitHub App as the only bypass. `release-linky.yml` pushes with that app's token, whose credentials (variable `RELEASE_APP_CLIENT_ID`, secret `RELEASE_APP_PRIVATE_KEY`) live in the `Production` environment, which admits only `main` and `linky-v*` tags (a release started by `CI` runs in `main`'s context, hotfixes included); `GITHUB_TOKEN` can't bypass rulesets, and the organization blocks deploy keys.
- The `fazole-production` branch has the same ruleset as `linky-production`. The `Fazole production` environment holds the same release app credentials and admits only `main` and `fazole-v*` tags.
- Tags `linky-v*`, `fazole-v*` and `packages-v*`, and the `v*` tags of releases before the rename, have a ruleset that restricts updates and deletions. Creation stays open, because the releases create their tags with `GITHUB_TOKEN`.
- npm: the trusted publisher of all three packages names `release-npm.yml`, with no environment or the `npm` environment.
- The README's app version badges read `version` from `apps/linky/package.json` on `linky-production` and `apps/fazole-app/package.json` on `fazole-production`. The other badges read GitHub deployments: `Production – linky-website` and `Production – fazole-site` (Vercel), `push` (`release-push.yml`) and `npm` (`release-npm.yml`). A job using an environment records a deployment, and GitHub creates the `push` and `npm` environments on their first run.

Pull requests keep their preview deployments.
