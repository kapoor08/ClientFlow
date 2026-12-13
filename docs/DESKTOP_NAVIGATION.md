# Desktop trusted navigation (CF-076)

The Electron main process uses `desktop/navigation-policy.ts` for URL decisions and installs `navigation-guards.ts` **before the first page load**. A string prefix never establishes trust. The configured application origin is fixed by the desktop development flag, rather than supplied by a renderer or deep link.

| Mode                       | Only trusted main-window origin |
| -------------------------- | ------------------------------- |
| Production/default         | `https://client-flow.in`        |
| `ELECTRON_ENV=development` | `http://localhost:3000`         |

Absolute HTTP(S) URLs are parsed with `URL` and compared by exact canonical `origin` (scheme, host and effective port). Default HTTPS port 443 and hostname case normalize to the same production origin. Alternate/nondefault ports, trailing-dot/subdomain/lookalike hosts, HTTP production URLs and development loopback aliases are not trusted. URLs containing userinfo, including empty `@` userinfo, are rejected even if their parsed destination host matches. Raw whitespace/control characters, backslashes, malformed/nonabsolute URLs and values longer than 8192 characters are rejected instead of relying on parser repair. Encoded path/query contents remain ordinary application data; a later redirect must pass the origin check again.

## Window behavior

- `will-navigate` and main-frame `will-redirect` use the same exact-origin predicate. The handlers read the current Electron event's `url`/`isMainFrame` details, avoiding the deprecated positional parameters in the installed Electron 45 API.
- Every `window.open`/new-window request returns `action: deny`. No secondary renderer is created or granted a preload. A trusted popup destination reuses the existing secured main window, including the invoice PDF link that previously requested a separate window. The user may need to navigate back after a PDF/document view; a separate desktop popup is no longer part of this flow.
- An ordinary credential-free external HTTP(S) destination is prevented from loading in the main window and sent through the CF-077 browser broker. It opens only after native confirmation. Lookalikes may therefore open as **external websites after confirmation**, but never acquire application-origin trust or load inside a new privileged window. Forbidden/malformed schemes and credential-bearing URLs are neither loaded nor passed to the OS by these handlers.
- Subframe redirects do not open the system browser or acquire main-window trust. Embedded challenge/payment/authentication frames remain subject to web isolation and the application's CSP; this change does not deny all external frames and break those flows.
- Main-process startup and deep-link navigation both resolve paths through `internalURL`, so a relative/absolute/network-path/control-character escape cannot change the configured origin. Existing desktop auth exchange token/nonce checks remain in place.
- Main-window preferences explicitly keep context isolation, sandbox and web security enabled; Node integration, worker/subframe Node integration and webview tags are disabled. Guards are attached before the first `loadURL` call. Promise failures from guarded popup loads or browser opens are consumed without printing URLs/provider errors.

This is the **main-window origin and popup boundary**. CF-077 adds the shared [external-open policy](DESKTOP_EXTERNAL_OPEN.md), including validated IPC sender identity, native confirmation and HTTP(S)-only handoff. Mailto/custom schemes are no longer opened by the IPC bridge. These changes do not replace deep-link command authorization, resource permissions, packaging/signing, CSP, server authorization or a complete renderer-compromise assessment.

## Verification

`desktop-navigation.test.ts` tests production/development URL matrices and the installed navigation guard callbacks, including deceptive hosts, credentials, ports, controls/backslashes, opaque/custom schemes, internal path escapes, redirect hops, popup denial, browser handoff, subframe behavior and rejected browser/load promises. `desktop-main-navigation.test.ts` imports the actual main-process entrypoint with mocked Electron APIs to verify startup order, security options, one-window behavior, actual modern redirect dispatch, deep links and development startup.

```powershell
npm test -- tests/unit/desktop-navigation.test.ts tests/unit/desktop-main-navigation.test.ts
npm run typecheck
npm run desktop:build
```

The TypeScript build emits both imported policy/guard modules under `desktop/dist/desktop`, covered by the existing package files allowlist. No dependency or schema/migration change is required. Tests create no real OS windows, external browser sessions or OAuth/provider requests. Installer packaging, signing and live Chromium/OS behavior are not established by mocked event tests. Before a desktop release, smoke-test same-origin navigation, invoice PDF view/download/back, system-browser OAuth and nonce handoff, rejected lookalike navigation and external links in a real Electron window on supported operating systems.

References reviewed for this change: [Electron navigation events and current event details](https://www.electronjs.org/docs/latest/api/web-contents#navigation-events), [Electron navigation security and URL parsing](https://www.electronjs.org/docs/latest/tutorial/security#13-disable-or-limit-navigation), and the installed `node_modules/electron/electron.d.ts` declarations. The source implementation is tested against the installed package, rather than assuming older callback signatures.

On 2026-12-07, 54 tests across both files passed, along with application/desktop typechecks, the desktop TypeScript build, changed-source/test ESLint, formatting and whitespace checks. Both new compiled modules were verified in the expected output directory. No live GUI/provider flow, installer signing or deployment was performed.
