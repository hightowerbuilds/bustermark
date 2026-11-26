# BusterMark guide

BusterMark is a local writing app for macOS. Your notes are ordinary Markdown or text files.

## Notes and saving

Choose **New Note** to create a Markdown note in the managed Notes folder. Its Desktop shortcut opens the same files. The welcome screen shows the Notes location and recent files.

Files in Notes autosave after you pause. **Settings → Appearances → Writing → Autosave external documents** controls files elsewhere, including external Markdown. When off, use **Save** (Command-S by default). The save strip shows the location, Saving, Saved, unsaved changes, or a detailed failure with Retry and Save As.

Deleting a file or folder moves it to macOS Trash. Use **Show in Trash** and Finder to restore it. Open drafts remain available if their file is moved or deleted.

## Writing and layout

The formatting toolbar supports headings, bold, italic and lists. Writing Style and Text Size change note typography. Interface Size scales controls separately from document text.

**Settings → Note layout** has column width, alignment, line spacing and margins with a live sample. Every-note defaults and folder overrides are saved on this Mac. A one-note override lasts until that note closes or the app restarts. More specific settings take precedence.

**Split View** opens two tabs alongside each other. At narrow widths, pane buttons switch between them while preserving both editors. Sidebars overlay the writing area in a small window; click the editor or use their close control to return to writing.

## Finding things

- **Find** (Command-F) searches the current note, including unsaved text. Option-C and Option-R toggle case and regex. Command-C still copies.
- **Quick Open** (Command-Option-P) finds filenames. Start with `#` for content, `>` for commands, or `:` for a line number.
- Content search offers **Current note**, **Open notes**, **Notes folder**, and **Workspace**. Open documents use their live text. Saved-file searches skip hidden/ignored, binary, unreadable and files larger than 1 MiB. The result summary reports limits and skipped files; narrow the phrase or choose Show up to 1,000.
- **Search Portal** searches open notes locally, including edits, and can retain a passage as a new note. Web search is a separate, explicitly sent assistant request.

## Optional AI

Open **AI Settings** for installation and sign-in guidance. Writing actions (Rephrase and AI review) use that provider and send the selected passage when requested. Chats have their own saved provider, model and draft; the provider menu applies only to that chat. Claude Code, Codex and OpenCode use your own signed-in tools.

The assistant can propose note and appearance changes for your approval. Replies support Markdown, code copying and source links. Links open only when clicked; reply HTML and remote pictures are not executed or loaded.

Attach up to eight text files or images. Text is limited to 256 KiB per file and 512 KiB per message; images must be at most 20 MiB and 16 megapixels. Pending attachments clear, with a notice, when changing chats/providers or closing the sidebar. They are sent only with the message.

Chat history is stored locally. Streaming checkpoints preserve partial responses; interrupted approvals are cancelled on restart. Show earlier entries to read long conversations.

## Printing

Print captures the current draft, including unsaved changes. The preview shows the exact prepared PDF pages and page count; printing and PDF export use that captured layout. Changing paper or orientation rebuilds it. Edits made after opening the dialog are excluded until you reopen Print.

Images print as descriptions. The print layout uses Georgia and Menlo on white paper; editor fonts, colors and effects are omitted. Choose a valid page range, copies and supported sides, or Save as PDF. Printer capabilities and paper output depend on the selected printer.

## Recovery

If a file changes externally, review the conflict before saving. You can keep the disk version, explicitly replace it with your draft, or return later. Dismissing the review keeps both versions and saving paused.

A recovery banner stays visible when session restore or backup storage fails. Retry the operation, reveal recovery files, or export open drafts. **Start fresh** asks for confirmation and archives the original session before replacing it. Keep the original files until you have checked recovered notes.

Text opening is limited to 8 MiB; image previews to 20 MiB and 16 megapixels. A refusal preserves the original file. Resize an image or split a large document in another app before opening it.

## Keyboard access

Settings → Hotkeys lists current bindings and conflicts. Rebinding records one combination; the default Keyboard Shortcuts chord is Command-K then Command-S. The command bar defaults to Control-backtick.

Use arrows, Home and End in the file tree; Right/Left expand or collapse, F2 renames, and Shift-F10 opens file actions, including Move to folder. Escape closes the top dialog and restores focus. Tab stays within an open modal.
