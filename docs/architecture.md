# Current architecture

This reference describes the shipped macOS app. [The user guide](user-guide.md) covers workflows; [macOS verification](macos-parity.md) records native checks.

- SolidJS owns the interface and lifecycle. `BusterProvider` composes services; `actions-*` coordinate tabs, saving and session recovery. `FeatureCommands` provides shared user and assistant actions with validation and approval semantics.
- Markdown uses ProseMirror over the shared text engine; plain text uses the canvas editor. `PanelRenderer` retains inactive editors and disposes closed ones. Canonical file paths identify documents across shortcuts, saves and watcher events.
- Tauri/Rust handles atomic file writes, path validation, trailing file-watch notifications, bounded file/image reads, Trash, session backups and native macOS services. User-selected saving and assistant workspace mutations have distinct command entry points.
- Assistant conversations own their process, draft and approvals. Bounded CLI I/O drains stderr continuously. Mutation revisions trigger changed-chat checkpoints; conversation files are committed through an atomic index. A legacy archive remains available after migration.
- Interface scale is shared by DOM dimensions and logical canvas coordinates. Document text size remains independent. Modal focus uses one topmost stack; pointer gestures cancel on blur, Escape, pointer cancellation and disposal.
- Printing prepares a script-free WebKit PDF from a captured draft, previews native PDF pages, then uses that artifact for PDFKit printing/export. It does not print the app webview.

Run `bunx tsc --noEmit`, `bun run test`, `bun run build`, native Cargo tests and Clippy. Native watcher, local HTTP and Trash tests need OS access outside restrictive sandboxes. UI browser mocks do not establish macOS/provider/printer acceptance.

Linux delivery, the integrated terminal/LSP/extensions, local-model support and all app-provided speech/read-aloud functionality are retired. macOS dictation can still enter text through normal input.

## Historical records

[Inherited implementation notes](documentation.md) and [Phase 1 history](../growth/phases/phase-1.md) are dated archives, not implementation requirements. Their superseded directions are retained for provenance only.
