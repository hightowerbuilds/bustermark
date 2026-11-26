# BusterMark

BusterMark is a macOS app. [macOS verification](docs/macos-parity.md) records
what has been checked natively on the Mac.

Start with the [current user guide](docs/user-guide.md) or [architecture guide](docs/architecture.md). Help in the app opens the same user guide.

**Download:** the signed, notarized DMG for Intel Macs (macOS 11 or later) is on the
[Releases page](https://github.com/hightowerbuilds/bustermark/releases). Open it and
drag BusterMark to Applications. There is no Apple Silicon build yet, and no
automatic updates; download new versions from the same page.

BusterMark is a local Markdown and plain-text writing workbench built with
Tauri 2, Rust, and SolidJS. Markdown notes use a ProseMirror block editor backed
by the shared text engine; other text files use the canvas editor. One tab bar
holds your notes and settings. Switching tabs preserves editor state, and closing
all tabs reveals the spinning Old English B, note actions and recent files.

Use **Split View** to see two notes, or a note and Settings, alongside each other.
Right-click a tab and choose **Open Alongside** to pair it with the current tab.
Each pane has a tab selector; drag the divider to resize, and use **Single View**
or a pane's expand button to return to one tab. Both editors retain their state,
and the pair and its width are restored when you reopen the app.

Print a note with the **Print** button, **File → Print…**, or **Command-P**.
BusterMark's confirmation dialog previews the exact captured pages and asks for the printer, copies, pages, paper size,
orientation, and sides. **Save as PDF** uses the same layout and a save-location
picker. Printing includes the current draft and unsaved changes. Ask the Language
Model to print a note and it opens the same dialog, waiting for your confirmation.
Markdown prints as formatted text; plain-text files retain their literal content.

New notes autosave in the persistent Notes directory and receive an unused
periodic-table element name. The Desktop shortcut points to that directory and
preserves existing Desktop items. Settings contains Appearances and Hotkeys,
including writing styles, interface zoom, and animated WGSL note backgrounds.
Color schemes are Dark, Light, a hue of your choice, or one you describe: the
Language Model makes eight readable colors, you approve them from a preview,
and they join a gallery in Appearances.
Courier uses ASCII drop caps for paragraphs of at least 40 visible characters,
with repeated whitespace counted as one space. Short fragments such as page
numbers and labels stay in ordinary text. Heading 1 and 2 use ASCII lettering
regardless of length.

The Language Model sidebar runs Claude Code, Codex or OpenCode through your signed-in tools. It keeps multiple saved chats,
searchable history, and per-chat drafts. Proposed document edits require approval
and support undo. It can create shader backgrounds and color schemes, change a
note's layout, search the web (DuckDuckGo, or Brave with a saved key), and look at
pictures from the web or your Notes folder. Drop images and text files on the
sidebar, paste a screenshot, or use the paperclip to send them with a message. Writing actions (Rephrase in the right-click menu,
and selection-scoped AI review) run on your own AI command-line tool and
subscription: Claude Code, Codex, or OpenCode. BusterMark stores no AI API keys
and calls no local models. The integrated terminal has been retired.

macOS retains Apple Dictionary lookup, clipboard and dictation
integration, and Keychain storage for the Brave Search key. Version 2 sessions preserve tab
order, the active tab, split view, cursor and selection, scrolling, and unsaved writing.
Version 1 sessions migrate while preserving their original session and backups.
The application identifier and storage locations remain unchanged.

## Development

Install Rust, Bun, and Xcode Command Line Tools. From this repository:

```sh
bun install --cwd packages/buster-path
bun run --cwd packages/buster-path build
bun install --frozen-lockfile
git config core.hooksPath scripts/git-hooks
bun run tauri dev
```

The `git config` line enables a pre-push hook that runs Clippy whenever the
commits being pushed change `src-tauri/`; CI does not lint. Stop an older dev instance before launching the updated native app.

## Mac shortcuts

| Action | Shortcut |
| --- | --- |
| New note | Command-N |
| Save | Command-S |
| Print | Command-P |
| Quick Open | Command-Option-P |
| Search commands | Command-Shift-P |
| Close tab | Command-W |
| Quit after saving the session | Command-Q |
| Settings | Command-comma |
| Language Model sidebar | Command-Shift-A |
| Command bar (`/` runs a command; anything else asks the Language Model) | Control-backtick |

## Checks and packaging

```sh
bunx tsc --noEmit
bun run test
bun run --cwd packages/buster-path test
bun run build
cargo test --manifest-path src-tauri/Cargo.toml --workspace --locked
bun run tauri build --bundles app,dmg
```

CI (`.github/workflows/ci.yml`) runs the type check, the frontend and path tests,
the build, and `cargo check` and `cargo test` on macOS. Rust is linted locally by
the pre-push hook, not in CI. Timing
benchmarks stay out of `bun run test` and CI, since they vary with machine load;
run them on demand with `bun run test:perf`.

Mac installers appear under `src-tauri/target/release/bundle/`. For a local debug
app, use `bun run tauri build --debug --bundles app`.

## Architecture

| Location | Responsibility |
| --- | --- |
| `src/editor/` | Block editor, canvas editor, and shared document engine |
| `src/ui/` | Tab workspace, settings, backgrounds, and Language Model sidebar |
| `src/lib/` | State, feature commands, persistence, model transports, and IPC |
| `src-tauri/src/` | Native filesystem, Claude/Codex/OpenCode bridges, shaders, and Mac services |
| `packages/buster-path/` | Shared path utilities |

See [internal commands](docs/internal-commands.md) for the shared human and AI
command services. The [implementation reference](docs/architecture.md) and
[growth plans](growth/phases/phase-0.md) retain historical implementation context.

## License

MIT
