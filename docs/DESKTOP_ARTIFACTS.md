# Desktop artifact identities (CF-078)

**CF-078 completed with native macOS verification on 2026-12-11.** Both actual x64 and arm64 DMGs passed image/architecture checks and downloaded-hash verification. Signing, notarization, installation lifecycle and public release promotion remain separate under CF-079.

## Release/download contract

`shared/desktop-artifacts.json` declares the supported release filenames. The download configuration consumes it; tests use the installed electron-builder `PlatformPackager.expandArtifactNamePattern` implementation to verify that the YAML patterns generate those exact filenames. Do not rename only the upload or only the frontend link.

| Platform | Architecture        | Exact uploaded asset name          |
| -------- | ------------------- | ---------------------------------- |
| Windows  | x64                 | `ClientFlow-win-x64.exe`           |
| macOS    | Intel x64           | `ClientFlow-mac-x64.dmg`           |
| macOS    | Apple Silicon arm64 | `ClientFlow-mac-arm64.dmg`         |
| Linux    | x64                 | `ClientFlow-linux-x86_64.AppImage` |

The AppImage architecture suffix is `x86_64`, as expanded by electron-builder, while its target architecture key is `x64`. Windows/Linux defaults are explicitly x64; no native ARM installer is advertised for them. macOS explicitly builds two separate DMGs, not a universal binary. Every supported filename is unique across platform/architecture/target.

These filenames are intentionally versionless **within a GitHub release**. GitHub's `/releases/latest/download/<filename>` path requires the exact asset basename; it does not strip a version or architecture suffix. Publish the newly named, verified assets in the intended release **before deploying the corresponding download links**. Existing differently named assets are not migrated, renamed or published by this change. Do not reuse the old ambiguous `ClientFlow.dmg` name for both architectures. Old Windows/Linux bookmarks also need release-owner consideration because their asset names changed.

The download card detects only the OS as a convenience. It presents both **macOS — Apple Silicon** and **macOS — Intel** instead of guessing CPU architecture from `MacIntel`/user-agent strings, which may be misleading. Both options remain available on other/unknown platforms. Windows/Linux links explicitly say x64. Download analytics include the selected architecture; these are user-selected links, not proof of device compatibility or install success.

## Native build and verification

`.github/workflows/desktop-macos-artifacts.yml` runs on relevant pull requests, manual dispatch, or pushes to the scoped `codex/cf-078-native-verification-*` branches. It pins Node 24.17.0 and npm 11.13.0 before `npm ci`. Two independent `macos-latest` matrix jobs build x64 and arm64 DMGs with `--publish never`. They upload separate CI artifacts (`unsigned-validation-ClientFlow-mac-x64`, `unsigned-validation-ClientFlow-mac-arm64`), each containing its exact-name DMG and verification JSON. Workflow repository permissions are read-only; no release is published.

On a macOS build machine with Node 24.17.0 and npm 11.13.0, run each architecture (or use the workflow):

```sh
npm ci
npm run desktop:build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config desktop/electron-builder.development.mjs --config.directories.output=desktop/dist-installer --mac dmg --x64 --publish never
node scripts/verify-macos-artifact.mjs x64 desktop/dist-installer
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config desktop/electron-builder.development.mjs --config.directories.output=desktop/dist-installer --mac dmg --arm64 --publish never
node scripts/verify-macos-artifact.mjs arm64 desktop/dist-installer
```

`verify-macos-artifact.mjs` requires the manifest filename, a nonempty UDIF image with the expected trailer signature, then uses macOS `hdiutil` to mount the **actual DMG read-only**. It runs `lipo -archs` on the executable inside that mounted image and requires exactly `x86_64` or `arm64` as appropriate. This prevents an incorrectly renamed/wrong-architecture image from passing based on its name alone. It detaches the image and removes only the empty temporary mount directory, then produces a streamed SHA-256, byte count and binary architecture report. Missing, invalid or mismatched assets fail the job.

Download both CI artifacts, retain the two verification reports, and confirm both jobs passed before uploading the DMGs to the release under the manifest names. Verify each published download URL and hash against the retained reports. The local tests' small synthetic disk-image fixtures use an injected architecture inspector; they test verifier logic and do **not** substitute for `hdiutil`/`lipo` or establish that a real DMG was built.

The CLI report now also records source context. In GitHub Actions it requires a clean checkout whose actual Git HEAD matches `GITHUB_SHA`, valid repository/run ID/run attempt metadata, and a macOS runner. Its `provenance` object records that commit, repository, run attempt and runner CPU. The existing `binaryArchitecture` field describes the executable inside the DMG; it can differ from the build runner CPU when cross-building. Both reports must match the reviewed checkout and workflow run/attempt before they are accepted. [GitHub's variable reference](https://docs.github.com/en/actions/reference/workflows-and-actions/variables) defines these runner-provided values. This context is not a cryptographic build attestation or evidence of signing.

Manual CLI builds are explicitly labeled `provenance.kind = "manual"`, with the available Git HEAD and checkout cleanliness. They do not acquire a GitHub run identity. A missing Git checkout is recorded as unknown/unclean; it cannot establish which reviewed source produced a manually supplied image. The standalone image-verification function used by synthetic unit fixtures does not add CI provenance.

CF-079 separates explicit unsigned development builds from signed release candidates. This architecture workflow now selects the development configuration and labels its CI uploads `unsigned-validation-ClientFlow-mac-<arch>`. It verifies artifact identity/architecture; it does not establish signing, notarization, Gatekeeper acceptance, launch behavior, auto-update metadata or CF-079 completion. No signing secrets are used. See the [signed release gate](DESKTOP_SIGNING.md) before promoting any installer; never publish unsigned-validation outputs as signed releases.

## Historical local evidence

On 2026-12-07, 14 tests across `desktop-artifacts.test.ts` and `desktop-downloads.test.tsx` passed. They verify all four real builder filename expansions against the manifest/download URLs, unique assets, explicit target architectures, both Mac choices on Intel/ARM OS hints, other/unknown OS access, selected-architecture analytics, CI matrix settings, and verifier acceptance/rejection behavior using synthetic fixtures. Application/desktop typechecks and the desktop TypeScript build passed. Changed-source/test ESLint has zero errors and one existing `set-state-in-effect` warning in the download card. Formatting and whitespace checks passed.

## Native verification accepted (2026-12-11)

Both jobs passed in [GitHub Actions run 48728398425](https://github.com/kapoor08/ClientFlow/actions/runs/48728398425) for source commit `910ac60551b91b74ae77fe745a5ca7c88f16625a`, attempt 1. Each actual DMG was mounted read-only on macOS and its executable architecture checked with `lipo`. Both runners were ARM64; the x64 image was cross-built. This establishes image identity and architecture, not launch compatibility on Intel hardware or signed-release acceptance.

| Image                      | Executable CPU | Bytes     | SHA-256                                                            |
| -------------------------- | -------------- | --------- | ------------------------------------------------------------------ |
| `ClientFlow-mac-x64.dmg`   | x86_64         | 125210507 | `71981514c8938fcf259cec7ad0f62711448d7637d54185daa1f6635a0c347e80` |
| `ClientFlow-mac-arm64.dmg` | arm64          | 121132090 | `a9eac8e2b0df6f526de1d36fb7d27ce44d43751d84631e83becab4700cee129e` |

Both images and their reports were downloaded and independently checked for byte count, UDIF trailer and matching SHA-256. Their reports identify the clean source checkout, run and attempt. Private local reports/images are retained under `test-results/cf078/`; the accepted evidence report is `native-evidence.json`. CI artifacts are unsigned validation outputs; no public release was published.

The verification-only branch `codex/cf-078-native-verification-20261211062430311` contains a deliberately minimal desktop build snapshot: 29 byte-matched source/build inputs plus three bootstrap metadata files. It is not the complete application and must not be merged into main. The actual application checkout was not committed or pushed. Git web deployment was disabled in the candidate snapshot.

The first native attempt failed during installation with npm 10's override resolver. Pinning Node 24.17.0 and npm 11.13.0 made both jobs pass using the same frozen lockfile; no dependency versions or lockfile were changed. Locally, **37 focused tests passed** (24 artifact/download tests and 13 signing regressions), along with test typechecking, desktop TypeScript build, changed-source/test ESLint and action pin validation. Tested source/build inputs were rechecked against the accepted candidate and saved local reports before completion. No migration is required.

Reference: [electron-builder file macros](https://www.electron.build/file-patterns/) and the installed `app-builder-lib`/`builder-util` artifact expansion code used by the local tests.
