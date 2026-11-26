# Signed Intel releases in GitHub Actions

The manual `Release` workflow builds an **existing tag**, verifies that its
version matches `package.json`, `src-tauri/tauri.conf.json` and
`src-tauri/Cargo.toml`, and creates a **draft** containing the notarized Intel DMG
and `SHA256SUMS.txt`. It refuses any tag that already has a release, including a
draft. A failed asset upload can leave a partial draft; inspect that draft before
deciding whether to remove it and rerun. Published assets are never replaced.

Configure these repository Actions secrets for `hightowerbuilds/bustermark`:

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64 of an exported Developer ID Application `.p12`, including its private key |
| `APPLE_CERTIFICATE_PASSWORD` | Nonempty password chosen for that export |
| `APPLE_SIGNING_IDENTITY` | Developer ID Application identity name or certificate SHA-1 |
| `APPLE_API_KEY` | App Store Connect team API key ID |
| `APPLE_API_ISSUER` | API key issuer ID |
| `APPLE_API_PRIVATE_KEY` | Complete `.p8` PEM contents, with real newlines |

Use the API-key method that succeeded for the local v0.1.0 release. The local
`bustermark-notary` keychain profile is not available on GitHub runners, and the
old Apple ID/password method failed. See
[Tauri's macOS signing guide](https://v2.tauri.app/distribute/sign/macos/) for
exporting the certificate and obtaining the API key.

Upload from files or interactive prompts; keep credentials out of source control,
shell history, chat and command-line argument values:

```sh
openssl base64 -A -in /path/to/developer-id.p12 | gh secret set APPLE_CERTIFICATE --repo hightowerbuilds/bustermark
gh secret set APPLE_CERTIFICATE_PASSWORD --repo hightowerbuilds/bustermark
gh secret set APPLE_SIGNING_IDENTITY --repo hightowerbuilds/bustermark
gh secret set APPLE_API_KEY --repo hightowerbuilds/bustermark
gh secret set APPLE_API_ISSUER --repo hightowerbuilds/bustermark
gh secret set APPLE_API_PRIVATE_KEY --repo hightowerbuilds/bustermark < /path/to/AuthKey.p8
gh secret list --repo hightowerbuilds/bustermark
```

After merging the workflow, update all three versions, pass CI, and push a stable
`vMAJOR.MINOR.PATCH` tag at the intended commit. Dispatch from `main` using that
tag. Existing `v0.1.0` is already published and cannot be reused. The workflow
builds on `macos-15-intel`, checks the app's architecture/signature/stapled ticket
and Gatekeeper status, submits the DMG separately to Apple, staples and verifies
it, and hashes the final bytes before uploading. The temporary `.p8` is removed
even when the job fails. It is never included in release assets or caches.

Review the draft and download/install its DMG before publishing it manually.
Credential provisioning and the first signed CI run are still required to verify
the hosted path; local workflow checks cannot establish Apple's acceptance.

# Native macOS acceptance

`native-macos-smoke.js` exercises real WKWebView controls and native IPC without
sending a model request. It creates test notes and chat drafts, closes tabs,
checks the animated B and WebGL shader pixels, and quits through Command-Q.
Launching it a second time checks persistence and quits again. Use a fresh app
identifier containing `.parity-smoke`; the harness refuses ordinary app storage.

From the repository root, build the frontend and prepare a disposable copy:

```sh
bun run build
python3 - <<'PY'
from pathlib import Path
import json, shutil, tempfile, uuid
root = Path.cwd()
dist = Path(tempfile.mkdtemp(prefix='buster-mac-smoke-', dir='/private/tmp'))
shutil.copytree(root / 'dist', dist, dirs_exist_ok=True)
shutil.copy2(root / 'scripts/native-macos-smoke.js', dist / 'native-macos-smoke.js')
index = dist / 'index.html'
index.write_text(index.read_text().replace('</body>', '<script src="/native-macos-smoke.js"></script></body>'))
identifier = 'com.lukehightower.buster.parity-smoke-' + uuid.uuid4().hex
config = {'identifier': identifier, 'build': {'frontendDist': str(dist)},
          'app': {'windows': [{'title': 'BusterMark Parity Smoke', 'width': 1400,
                              'height': 900, 'closable': True}]}}
Path('/private/tmp/bustermark-macos-smoke-config.json').write_text(json.dumps(config))
Path('/private/tmp/bustermark-macos-smoke-dist.txt').write_text(str(dist))
print('Result:', Path.home() / 'Library/Application Support' / identifier / 'Notes/native-macos-smoke-result.json')
PY
bun build src/lib/background-renderer.ts --target browser --format esm --outfile "$(cat /private/tmp/bustermark-macos-smoke-dist.txt)/background-renderer.js"
TAURI_CONFIG="$(cat /private/tmp/bustermark-macos-smoke-config.json)" cargo build --manifest-path src-tauri/Cargo.toml --locked --features tauri/custom-protocol
./src-tauri/target/debug/bustermark
./src-tauri/target/debug/bustermark
```

Inspect the printed result path: success is `ok: true` with `phase: 2`. The
session should be version 2 with no tabs, and `session/.running` should be absent.
On failure the test window stays open and the report includes the failed check.
Quit that isolated window before rebuilding.

Restore the ordinary binary and app bundle after testing:

```sh
bun run tauri build --debug --bundles app
```

The test identifier owns its own Application Support folder and Desktop shortcut.
Move those test artifacts aside after inspecting them; preserve the main app's
storage and any unrelated Desktop items.

For split-view acceptance, use `native-macos-split-smoke.js` in the same setup
instead of `native-macos-smoke.js` (the background-renderer bundle is unnecessary).
It checks two live editors, focused formatting and undo, independent autosaves,
note-plus-Settings layout, the pane selector, the tab context menu, resizing,
collapse, saved layout on a second launch, and last-tab welcome. Its report is
`Notes/native-macos-split-smoke-result.json`; success is `ok: true`, `phase: 2`.

For the Spread menu (growth/phases/text-motion.md), stage
`native-macos-spread-smoke.js` with `python3 scripts/prepare-native-macos-smoke.py spread`
and build with its config, as for printing below. One launch writes three paragraphs, right-clicks a word, and
checks the first frame against the page's glyph boxes, that no word overlaps the
opening, that Define grows the opening and the word's letters spell the headword, that later paragraphs slide down, that Escape returns every word
exactly, Copy and Bold through the catalog, undo, and that blank space keeps the
native menu. It records frame timing. Its report is
`Notes/native-macos-spread-smoke-result.json`; success is `ok: true`, `phase: 1`.
Each launch also creates a `bustermark-workspace-N` Desktop link to its test
Notes folder; remove it with the test's Application Support folder.

The full spread run takes about two minutes and needs its window in front: when
it loses focus, clipboard writes fail and animation frames pause, so steps fail
at random. Run it before an important commit while away from the Mac. For a
quick check of the Courier writing style (drop caps and ASCII headings), stage
with `--only courier`, which runs just that section in about twenty seconds.
`--only emphasis` checks the clicked word's 2px increase, restoration on close,
formatting, phrase selections, and the hard-break fallback without model requests.
`--only polish` runs keyboard entry, neighbouring paragraphs, Keep as note,
landing after Bold, resizing, printing, Spread Motion, and Spelling (one live
Claude Haiku request) in about forty seconds.

`python3 scripts/prepare-native-macos-smoke.py scheme` stages the color scheme
check (growth/phases/color-schemes.md). It seeds a test shader background, then
Claude Haiku makes a light and a dark scheme, each approved from its preview; the
Settings gallery switches between them, and Courier and the shader background are
applied under the dark scheme. At each `stage` in the report the page waits for an
`ack-<stage>.txt` in its Notes folder, so a screenshot of WebKit's real selection
painting can be taken from outside first. Two small live requests; about two
minutes. Its report is `Notes/native-macos-scheme-smoke-result.json`.

`python3 scripts/prepare-native-macos-smoke.py assistant` stages the live
Assistant check: Claude Code, Codex, and OpenCode each read the open notes and
edit one after approval, then Claude shows Deny, Stop, and switching provider. It
sends small requests on the writer's real subscriptions and takes about two
minutes. Its report is `Notes/native-macos-assistant-smoke-result.json`.

`python3 scripts/prepare-native-macos-smoke.py command-bar` stages the command
bar check (growth/phases/phase-4.md). It opens the bar from the toolbar and with
Ctrl+`, completes and runs `/` commands inline, checks Escape returns focus to the
note, and sends one small Claude Haiku request through the bar to the sidebar. It
pauses at `suggestions` and `result` for an outside screenshot until
`ack-<stage>.txt` appears in its Notes folder. Its report is
`Notes/native-macos-command-bar-smoke-result.json`; success is `ok: true`.

`python3 scripts/prepare-native-macos-smoke.py attachments` stages the chat
attachments check (growth/phases/chat-attachments.md). It seeds real fixture files
in `Notes/attach-fixtures/`, checks the limits and refusals, then sends a pasted
image and a dropped text file to Claude Haiku, picked files to Codex, and dropped
files to OpenCode's default model, and stops a response mid-flight. Drops arrive as
Tauri's drag-drop event with real paths; only the file picker call is answered by
the harness. At `codex-sent` and `codex-reset` it waits for `ack-<stage>.txt` so
the app cache's `assistant-attachments` folder can be checked from outside. Three
small live requests; a few minutes. Its report is
`Notes/native-macos-attachments-smoke-result.json`; success is `ok: true`.

`python3 scripts/prepare-native-macos-smoke.py vision` stages the Assistant's
image viewing and phrase search check (growth/phases/image-viewing.md and
phase-3.md section 3). It seeds a swatch in a random color plus two notes. Claude
Haiku views a Wikimedia Commons painting by URL and the swatch, uses `web images`
and keyless `web search`, and finds "seventeen gulls" (opening Lighthouse.md with
it selected). Codex and OpenCode then name the swatch. Writes are approved
automatically. About seven small live requests. Its report is
`Notes/native-macos-vision-smoke-result.json`; success is `ok: true`.

`python3 scripts/prepare-native-macos-smoke.py phase3` stages the Phase 3 check.
It seeds Garden.md and stages a CLI folder at
`/private/tmp/bustermark-macos-phase3-smoke-cli`. Its `current` link points at your
real `claude`, next to links to the fake CLIs in `scripts/fake-cli/`. Launch with:

```sh
BUSTERMARK_CLI_DIR=/private/tmp/bustermark-macos-phase3-smoke-cli/current \
BUSTERMARK_FAKE_STATE=/private/tmp/bustermark-macos-phase3-smoke-cli \
./src-tauri/target/debug/bustermark
```

Debug builds look for `claude` only in `BUSTERMARK_CLI_DIR`. On Claude Haiku the
check:
- makes a layout change through the Assistant and undoes it in the chat;
- applies Reading room and resets it from Settings › Note layout;
- runs `/note open` and `/selection ai` from the command bar.

Then, at each `cli-<variant>` stage, the driver repoints `current` at that variant
and writes `ack-cli-<variant>.txt`: not-installed, signed-out, crash, expired, and
back to `real`. The page checks the setup views, the crash and expiry notices, and
**Check again** recovering. Its report is
`Notes/native-macos-phase3-smoke-result.json`; success is `ok: true`.

For printing, prepare a disposable bundle with fixture routing using:

```sh
bun run build
python3 scripts/prepare-native-macos-smoke.py print
TAURI_CONFIG="$(cat /private/tmp/bustermark-macos-print-smoke-config.json)" cargo build --manifest-path src-tauri/Cargo.toml --locked --features tauri/custom-protocol
./src-tauri/target/debug/bustermark
```

One launch checks toolbar, File menu, Command-P, Cancel, Escape, inline
validation, live draft capture, native PDF output, and editor preservation. It
drives the real model command handler with a fixture transport to verify waiting,
cancellation, confirmed PDF success, and Stop. It intercepts the save-location
picker and refuses every physical printer request. Its report is
`Notes/native-macos-print-smoke-result.json`; success is `ok: true`. The generated
Letter portrait, page-two-only, and A4 landscape PDFs can be inspected with:

```sh
swift -module-cache-path /private/tmp/bustermark-print-swift-cache scripts/verify-print-pdfs.swift /absolute/test/Notes
```

The probe checks page counts, dimensions, text, range selection, and exclusion
of app controls.

For real paper, `python3 scripts/prepare-native-macos-smoke.py printer` stages
`native-macos-printer-smoke.js` with a one-page `Printer-check.md`. Build and launch as
for printing. It opens the note with the command bar, presses Command-P, chooses the
system default printer (never a fax queue), confirms one copy of Letter portrait,
one-sided, and sends exactly one job; a second is refused. Its report is
`Notes/native-macos-printer-smoke-result.json`. Confirm the job finished with
`lpstat -W completed -o`, then check the page by hand.
