/**
 * BusterProvider — central state provider for the Buster IDE.
 *
 * Owns the createStore and engine Map. All action implementations
 * live in buster-actions.ts via dependency injection.
 * This file handles: store creation, effects, event listeners, initialization.
 */

import { type Component, type JSX, batch, untrack, createEffect, createSignal, Show, onCleanup } from "solid-js";
import { createStore } from "solid-js/store";
import { BusterContext, type BusterContextValue, type EngineMap } from "./buster-context";
import type { BusterStoreState } from "./store-types";
import type { EditorEngine } from "../editor/engine";
import { readRecentFiles } from "./recent-files";
import { showInfo, showError } from "./notify";
import { createBusterActions } from "./buster-actions";
import { createWorkbenchCommands } from "./workbench-commands";
import { focusTabPanel } from "./focus-service";
import { registerSelectionCommands } from "./selection-commands";
import { clipboardWrite } from "./clipboard";
import { createWritingReview, registerWritingReviewCommands } from "./writing-review";
import { aiOneShot, isAiProvider } from "./ai-oneshot";
import { lookupSelection } from "./selection-lookup";
import { CommandFailure } from "./feature-commands";
import { createWritingAppearance, registerWritingAppearanceCommands, WRITING_APPEARANCE_KEY } from "./writing-appearance";
import { createWritingFormatting, registerWritingFormattingCommands } from "./writing-format";
import { createSearchPortal, registerSearchPortalCommands } from "./search-portal";

import { createAppCloseHandler, isAppCloseShortcut } from "./app-lifecycle";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { closeApp } from "./session";
import { resolveFilePath, setWorkspaceRootIpc, loadBackupBuffer, watchFile, unwatchFile } from "./ipc";
import type { AppSettings } from "./ipc";
import { loadSessionFromDisk } from "./session";
import { prepareSessionRestore } from "./session-restore";
import { isNotesPath, movedFilePath } from "./notes-storage";
import { initializeNotesWorkspace, listWorkspaceFiles, workspaceSearch, readFile, createFile, writeFile, renameEntry } from "./ipc";
import { setupFileWatcher } from "./file-watcher";
import { createExternalChanges } from "./external-changes";
import { setupMenuHandlers } from "./menu-handlers";
import { listen } from "@tauri-apps/api/event";
import { CATPPUCCIN } from "./theme";
import { autoSaveDelay } from "./note-save-policy";
import { createAssistantWorkspace } from "./assistant-workspace";
import { nativeChatHistory } from "./chat-history";
import { registerDocumentEditCommands } from "./document-edit";
import { registerNoteCommands } from "./note-commands";
import { createPrinting, registerPrintCommands } from "./printing";
import { printPrinters, printDocument } from "./ipc";
import { createBackgrounds, nativeBackgroundIpc } from "./backgrounds";
import { registerBackgroundCommands } from "./background-commands";
import { createColorSchemes, nativeColorSchemeIpc } from "./color-schemes";
import { registerColorSchemeCommands } from "./color-scheme-commands";
import { registerImageCommands } from "./image-commands";
import { registerWebSearchCommands } from "./web-search";
import { createClaudeCodeTransport } from "./assistant-transport";
import { isMarkdownPath } from "../editor/writing-viewport";
import { DEFAULT_FONT_FAMILY, setEditorFontFamily } from "../editor/text-measure";

// ── Default settings ─────────────────────────────────────────

const DEFAULT_SETTINGS: AppSettings = {
  word_wrap: true,
  font_size: 14,
  font_family: DEFAULT_FONT_FAMILY,
  tab_size: 4,
  use_spaces: true,
  line_numbers: true,
  cursor_blink: true,
  ui_zoom: 100,
  recent_folders: [],
  theme_mode: "dark",
  theme_hue: -1,
  theme_scheme_id: "",
  effect_cursor_glow: 0,
  effect_vignette: 0,
  effect_grain: 0,
  keybindings: {},
  syntax_colors: {},
  auto_save: false,
  auto_save_delay_ms: 1500,
  language_settings: {},
  blog_theme: "none",
  show_indent_guides: true,
  show_whitespace: false,
  ai_provider: "claude",
  spread_motion: "calm",
};



// ── Initial store state ──────────────────────────────────────

const INITIAL_STATE: BusterStoreState = {
  tabs: [],
  activeTabId: null,
  splitView: null,
  fileTexts: {},
  scrollPositions: {},
  fileTabCounter: 0,

  cursorLine: 0,
  cursorCol: 0,

  findVisible: false,
  paletteVisible: false,
  paletteInitialQuery: "",
  syncing: false,
  fileLoading: false,

  sidebarWidth: 220,
  sidebarVisible: true,

  dirtyCloseTabId: null,
  dirtyCloseFileName: "",
  extChangeTabId: null,
  extChangeFileName: "",
  extChangeDismissed: false,
  extChangeRevision: 0,
  extChangeDiskText: null,

  searchMatches: [],
  currentSearchIdx: -1,

  settings: DEFAULT_SETTINGS,
  palette: CATPPUCCIN,
  workspaceRoot: null,
  notesRoot: null,
  notesDesktopLink: null,
  notesStorageWarning: null,
  sessionWarning: null,
  sessionRestoreFailed: false,
  activeFilePath: null,

  recentFiles: readRecentFiles(),
  tabTrapping: true,
};

// ── Provider component ───────────────────────────────────────

const BusterProvider: Component<{ children: JSX.Element }> = (props) => {
  const [initialized, setInitialized] = createSignal(false);
  const [store, setStore] = createStore<BusterStoreState>({ ...INITIAL_STATE });


  // Engine map (non-reactive — EditorEngine instances can't be proxied)
  const engineMapRaw = new Map<string, EditorEngine>();
  const [engineRevision, setEngineRevision] = createSignal(0);
  const engines: EngineMap = {
    revision: engineRevision,
    get: (id) => engineMapRaw.get(id),
    set: (id, e) => { engineMapRaw.set(id, e); setEngineRevision(n => n + 1); },
    delete: (id) => { engineMapRaw.delete(id); setEngineRevision(n => n + 1); },
    get map() { return engineMapRaw; },
  };

  // Mutable ref for external change disk content
  const externalChanges = createExternalChanges({
    tab: id => store.tabs.find(tab => tab.id === id),
    engine: id => engines.get(id),
    present: conflict => batch(() => {
      setStore("extChangeTabId", conflict?.tabId ?? null);
      setStore("extChangeFileName", conflict?.name ?? "");
      setStore("extChangeDismissed", conflict?.dismissed ?? false);
      setStore("extChangeRevision", conflict?.revision ?? 0);
      setStore("extChangeDiskText", conflict?.text ?? null);
    }),
    loaded: id => { setStore("tabs", tab => tab.id === id, "dirty", false); showInfo("Loaded from disk; Undo restores your previous writing"); },
  });
  const extChangeDiskContent = { value: "", resolve: externalChanges.resolve };
  createEffect(() => { store.tabs.map(tab => tab.path); untrack(externalChanges.sync); });

  // Unlisten handles
  const menuListeners: Array<() => void> = [];
  onCleanup(() => menuListeners.forEach(u => u()));

  // ── Create actions via dependency injection ─────────────────

  const colorSchemes = createColorSchemes(nativeColorSchemeIpc);
  void colorSchemes.load();
  const allActions = createBusterActions({ store, setStore, engines, extChangeDiskContent, canSave: id => !externalChanges.has(id),
    schemeColors: id => colorSchemes.byId(id)?.colors });
  const actions = allActions; // allActions includes internal methods too
  // A shown scheme repaints when the library loads or the scheme's colors change.
  createEffect(() => {
    if (store.settings.theme_mode !== "scheme") return;
    JSON.stringify(colorSchemes.byId(store.settings.theme_scheme_id)?.colors ?? null);
    untrack(() => actions.rebuildPalette(store.settings));
  });
  const commands = createWorkbenchCommands({
    tabs: () => store.tabs,
    activeTabId: () => store.activeTabId,
    workspaceRoot: () => store.workspaceRoot,
    document: (id) => {
      const engine = engines.get(id);
      return engine ? { text: engine.getText(), revision: engine.editSeq(), dirty: engine.dirty() } : null;
    },
    focusTab: (id) => { actions.switchToTab(id); focusTabPanel(id); },
    createNote: actions.createNewFile,
  });

  // ── Session persistence ─────────────────────────────────────
  registerSelectionCommands(commands, {
    hasTab: id => store.tabs.some(tab => tab.id === id && tab.type === "file"), engine: id => engines.get(id),
    readClipboard: () => navigator.clipboard.readText(), writeClipboard: clipboardWrite,
  });
  registerDocumentEditCommands(commands, {
    hasTab: id => store.tabs.some(tab => tab.id === id && tab.type === "file"), engine: id => engines.get(id),
  });
  registerNoteCommands(commands, {
    notesRoot: () => store.notesRoot,
    tabs: () => store.tabs,
    engine: id => engines.get(id),
    listFiles: listWorkspaceFiles,
    searchFiles: workspaceSearch,
    readFile,
    createFile,
    writeFile: (path, content) => writeFile(path, content, true),
    renameFile: renameEntry,
    openFile: actions.openFile,
    waitForEngine: async id => {
      for (let waited = 0; waited < 3000 && !engines.get(id); waited += 50) await new Promise(resolve => setTimeout(resolve, 50));
      return engines.get(id);
    },
  });
  const writing = createWritingReview({
    engine: id => engines.get(id),
    hasTab: id => store.tabs.some(tab => tab.id === id),
    openPanel: (id, kind) => batch(() => {
      const tabId = `review_${id}`;
      setStore("tabs", tabs => [...tabs, { id: tabId, name: kind === "lookup" ? "Look up" : "AI review", path: id, type: "writing-review", dirty: false }]);
      actions.switchToTab(tabId);
      return tabId;
    }),
    createNote: (text, reviewTabId) => batch(() => {
      actions.switchToTab(reviewTabId);
      const id = actions.createNewFile();
      setStore("fileTexts", id, text);
      const engine = engines.get(id);
      if (engine) { engine.loadText(text); engine.markDirty(); }
      setStore("tabs", tab => tab.id === id, "dirty", true);
      return id;
    }),
    focusSource: target => { actions.switchToTab(target.tabId); focusTabPanel(target.tabId); },
    closePanel: actions.handleTabClose,
    lookup: lookupSelection,
    oneShot: aiOneShot,
  });
  registerWritingReviewCommands(commands, writing);
  createEffect(() => {
    store.tabs.map(tab => tab.id);
    untrack(() => writing.reconcile());
  });
  onCleanup(writing.dispose);
  const formatting = createWritingFormatting({
    tabs: () => store.tabs,
    engine: id => { engines.revision(); return engines.get(id); },
  });
  registerWritingFormattingCommands(commands, formatting);
  const search = createSearchPortal({
    activeTabId: () => store.activeTabId,
    notes: () => store.tabs.filter(tab => tab.type === "file").map(tab => ({ tabId: tab.id, name: tab.name })),
    engine: id => { engines.revision(); return engines.get(id); },
    hasTab: id => store.tabs.some(tab => tab.id === id),
    openPanel: id => batch(() => {
      const tabId = `search_${id}`;
      setStore("tabs", tabs => [...tabs, { id: tabId, name: "Search", path: id, type: "search-portal", dirty: false }]);
      actions.switchToTab(tabId);
      return tabId;
    }),
    focusPanel: id => { actions.switchToTab(id); focusTabPanel(id); },
    closePanel: actions.handleTabClose,
    focusSource: target => { actions.switchToTab(target.tabId); focusTabPanel(target.tabId); },
    createNote: (text, portalTabId) => batch(() => {
      actions.switchToTab(portalTabId);
      const id = actions.createNewFile(); setStore("fileTexts", id, text);
      const engine = engines.get(id); if (engine) { engine.loadText(text); engine.markDirty(); }
      setStore("tabs", tab => tab.id === id, "dirty", true); return id;
    }),
    reviewPassage: target => {
      actions.switchToTab(target.tabId);
      const engine = engines.get(target.tabId);
      if (!engine || !store.tabs.some(tab => tab.id === target.tabId)) throw new CommandFailure("NOT_FOUND", "The source note is no longer available.");
      engine.setSelection(target.range.anchor, target.range.head);
      return writing.start(target, "ai");
    },
  });
  registerSearchPortalCommands(commands, search);
  createEffect(() => { store.tabs.map(tab => tab.id); untrack(() => search.reconcile()); });
  const appearance = createWritingAppearance({
    tabIds: () => store.tabs.filter(tab => tab.type === "file").map(tab => tab.id),
    workspaceId: () => store.workspaceRoot,
    load: () => localStorage.getItem(WRITING_APPEARANCE_KEY),
    save: value => localStorage.setItem(WRITING_APPEARANCE_KEY, value),
  });
  registerWritingAppearanceCommands(commands, appearance);
  const backgrounds = createBackgrounds(nativeBackgroundIpc);
  void backgrounds.load();
  registerBackgroundCommands(commands, backgrounds);
  registerColorSchemeCommands(commands, colorSchemes, { settings: () => store.settings, update: actions.updateSettings, palette: () => store.palette });
  registerWebSearchCommands(commands);
  registerImageCommands(commands, undefined, () => store.notesRoot);
  const printing = createPrinting({
    tabs: () => store.tabs,
    text: id => engines.get(id)?.getText() ?? store.fileTexts[id],
    printers: printPrinters,
    submit: printDocument,
    preview: request => invoke("print_preview", {request}),
    previewPage: (jobId,page) => invoke("print_preview_page", {jobId,page}),
    choosePdfPath: async title => {
      const { save } = await import("@tauri-apps/plugin-dialog");
      return save({ title: "Save Printed Note as PDF", defaultPath: `${title.replace(/\.[^.]+$/, "")}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    },
  });
  registerPrintCommands(commands, printing);
  onCleanup(printing.dispose);
  // Created after every catalog is registered; each conversation snapshots the tool list.
  const assistant = createAssistantWorkspace({
    commands,
    transport: id => createClaudeCodeTransport(id),
    defaultProvider: () => isAiProvider(store.settings.ai_provider) ? store.settings.ai_provider : "claude",
    history: nativeChatHistory,
    storage: { get: key => localStorage.getItem(key), set: (key, value) => localStorage.setItem(key, value) },
  });
  onCleanup(() => void assistant.dispose());

  const autoSaveInterval = setInterval(actions.saveSessionNow, 30_000);
  onCleanup(() => clearInterval(autoSaveInterval));

  const dirtySinceByTab = new Map<string, number>();
  const editSeqByTab = new Map<string, number>();
  const fileAutoSaveInterval = setInterval(() => {
    const now = Date.now();
    for (const tab of store.tabs) {
      if (externalChanges.has(tab.id)) continue;
      if (tab.type !== "file" || !tab.path) {
        dirtySinceByTab.delete(tab.id);
        editSeqByTab.delete(tab.id);
        continue;
      }

      const engine = engines.get(tab.id);
      if (!engine || !engine.dirty()) {
        dirtySinceByTab.delete(tab.id);
        editSeqByTab.delete(tab.id);
        continue;
      }

      const seq = engine.editSeq();
      if (editSeqByTab.get(tab.id) !== seq) {
        editSeqByTab.set(tab.id, seq);
        dirtySinceByTab.set(tab.id, now);
      }

      const managedNote = isNotesPath(tab.path, store.notesRoot);
      const delay = autoSaveDelay(store.settings, tab.path, store.notesRoot);
      if (delay === null) continue;

      const dirtySince = dirtySinceByTab.get(tab.id) ?? now;
      if (now - dirtySince >= delay) {
        dirtySinceByTab.set(tab.id, now);
        actions.saveTab(tab.id, { silent: true, requirePath: true }).catch(error => {
          if (managedNote || isMarkdownPath(tab.path)) setStore("notesStorageWarning", `A note could not be saved. Your edits remain open: ${String(error)}`);
        });
      }
    }
  }, 500);
  onCleanup(() => clearInterval(fileAutoSaveInterval));

  const handleVisibility = () => { if (document.hidden) actions.saveSessionNow(); };
  document.addEventListener("visibilitychange", handleVisibility);
  onCleanup(() => document.removeEventListener("visibilitychange", handleVisibility));

  const requestClose = createAppCloseHandler(
    async () => { printing.prepareClose(); await assistant.prepareClose(); await actions.saveSessionNow(true); }, closeApp,
    error => showError(`Could not save your session. The app remains open: ${String(error)}`),
  );
  let closeListenerDisposed = false;
  listen("window-close-requested", requestClose).then(async unlisten => {
    if (closeListenerDisposed) { unlisten(); return; }
    menuListeners.push(unlisten);
    await invoke("set_close_handler_ready", { ready: true });
  }).catch(error => showError(`Could not register app closing: ${String(error)}`));
  const handleAppCloseKey = (event: KeyboardEvent) => {
    if (!isAppCloseShortcut(event, navigator.platform.startsWith("Mac"))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) void getCurrentWindow().close().catch(error => showError(String(error)));
  };
  window.addEventListener("keydown", handleAppCloseKey, true);
  onCleanup(() => {
    closeListenerDisposed = true;
    window.removeEventListener("keydown", handleAppCloseKey, true);
    void invoke("set_close_handler_ready", { ready: false });
  });

  // ── Effects ─────────────────────────────────────────────────

  // Sync workspace root to Rust backend
  createEffect(() => {
    setWorkspaceRootIpc(store.workspaceRoot ?? null).catch(() => {});
  });

  createEffect(() => {
    setEditorFontFamily(store.settings.font_family);
  });

  // Keep activeFilePath in sync with active tab
  createEffect(() => {
    const tab = actions.activeTab();
    setStore("activeFilePath", tab?.type === "file" ? tab.path : null);
    const cursor = tab ? engines.get(tab.id)?.cursor() : null;
    setStore("cursorLine", cursor?.line ?? 0);
    setStore("cursorCol", cursor?.col ?? 0);
  });

  // ── Initialization ──────────────────────────────────────────

  const handleEntryChanged = (event: Event) => {
    const { oldPath, newPath } = (event as CustomEvent<{ oldPath: string; newPath: string | null }>).detail;
    for (const tab of [...store.tabs]) {
      if (tab.type !== "file") continue;
      const next = movedFilePath(tab.path, oldPath, newPath);
      if (next === undefined) continue;
      unwatchFile(tab.path).catch(() => {});
      if (next === null) {
        engines.get(tab.id)?.markDirty();
        setStore("tabs", t => t.id === tab.id, { path: "", dirty: true });
        showInfo(`${tab.name} was deleted from disk. Its open draft is retained for Save As.`);
      } else {
        setStore("tabs", t => t.id === tab.id, { path: next, name: next.split("/").pop()! });
        watchFile(next).catch(() => showError("File watcher failed after moving the note"));
      }
    }
  };
  window.addEventListener("buster-entry-changed", handleEntryChanged);
  onCleanup(() => window.removeEventListener("buster-entry-changed", handleEntryChanged));

  // Crash detection
  import("./ipc").then(({ setRunningFlag }) => {
    setRunningFlag().then(wasDirty => {
      if (wasDirty) console.info("Previous session did not exit cleanly; checking recovery data.");
    }).catch(() => {});
  });

  actions.initSettings();

  // File watcher
  setupFileWatcher({
    getTabs: () => store.tabs,
    getEngine: (tabId) => engines.get(tabId),
    showConflictDialog: externalChanges.receive,
  }).then(u => menuListeners.push(u));

  // Menu handlers (Cmd+Z, Cmd+C, etc.)
  setupMenuHandlers({
    activeEngine: actions.activeEngine,
    changeDirectory: actions.changeDirectory,
    closeDirectory: actions.closeDirectory,
    openSettings: actions.createSettingsTab,
    closeActiveTab: () => {
      const id = store.activeTabId;
      if (id) actions.handleTabClose(id);
    },
    createNewFile: actions.createNewFile,
    handleSave: actions.handleSave,
    handleSaveAs: actions.handleSaveAs,
    handlePrint: () => printing.open(store.activeTabId),
  }).then(handles => menuListeners.push(...handles));

  // ── Restore session ─────────────────────────────────────────

  const [recoveryBusy, setRecoveryBusy] = createSignal(false);
  async function restoreSession() {
    let restoredTabId: string | null = null;
    let notesFirstRun = false;
    try {
      const notes = await initializeNotesWorkspace();
      notesFirstRun = notes.first_run;
      setStore("notesRoot", notes.root);
      setStore("notesDesktopLink", notes.desktop_link);
      setStore("notesStorageWarning", notes.warning);
    } catch (error) {
      setStore("notesStorageWarning", `The Notes folder could not be opened: ${String(error)}`);
    }
    try {
      const session = await loadSessionFromDisk();
      if (session) {
        await setWorkspaceRootIpc(session.workspace_root);
        const restored = await prepareSessionRestore(session, {
          readFile: async path => (await actions.loadFileContent(path)).content,
          readBackup: loadBackupBuffer,
          resolvePath: resolveFilePath,
        });
        setStore("workspaceRoot", session.workspace_root);
        setStore("sidebarVisible", session.tabs.some(tab => tab.type === "explorer") ? true : session.sidebar_visible ?? true);
        const sw = session.sidebar_width;
        setStore("sidebarWidth", sw >= 140 && sw <= 600 ? sw : 220);
        setStore("fileTexts", restored.fileTexts);
        setStore("scrollPositions", restored.scrollPositions);
        setStore("tabs", restored.tabs);
        // Protect recovered drafts before any editor mounts or autosave can run.
        for (const conflict of restored.conflicts) {
          externalChanges.receive(conflict.tabId, conflict.name, conflict.text);
        }
        restoredTabId = restored.activeTabId;
        for (const tab of restored.tabs) {
          const file = tab.id.match(/^file_(\d+)$/);
          if (file) setStore("fileTabCounter", c => Math.max(c, Number(file[1])));
          if (tab.type === "file" && tab.path) {
            watchFile(tab.path).catch(() => {});
          }
        }
        setStore("activeTabId", restored.activeTabId);
        setStore("splitView", restored.splitView);
        if (restored.skipped.length) showInfo(`Skipped ${restored.skipped.length} unavailable or retired session tabs`);
        if (restored.tabs.some(tab => tab.dirty)) showInfo("Restored unsaved writing from session backups");
      }
      if (store.notesRoot && (!store.workspaceRoot || notesFirstRun)) {
        await setWorkspaceRootIpc(store.notesRoot);
        setStore("workspaceRoot", store.notesRoot);
      }
      actions.finishSessionRestore();
      setStore("sessionWarning", null);
      setStore("sessionRestoreFailed", false);
    } catch (error) {
      // Keep the prior on-disk session intact if recovery is incomplete.
      setStore("sessionRestoreFailed", true);
      setStore("sessionWarning", `Session recovery failed: ${String(error)}. Existing recovery files are preserved.`);
      console.error("Session recovery failed:", error);
      showError("Session recovery failed — automatic session saves are paused. Existing backups are preserved.");
    } finally {
      setInitialized(true);
      // WebKit can initially focus the first mounted input. Restore the saved
      // tab after mounting.
      if (restoredTabId) actions.switchToTab(restoredTabId);
    }
  }
  void restoreSession();

  async function recoveryAction(work: () => Promise<void>) {
    if (recoveryBusy()) return;
    setRecoveryBusy(true);
    try { await work(); } catch (error) { setStore("sessionWarning", String(error)); }
    finally { setRecoveryBusy(false); }
  }
  const recovery = {
    busy: recoveryBusy,
    retry: () => recoveryAction(async () => {
      if (store.sessionRestoreFailed) {
        if (store.tabs.length) throw new Error("Save or export and close your current drafts before retrying the previous session.");
        await restoreSession();
      } else await actions.saveSessionNow(true);
    }),
    reveal: () => recoveryAction(async () => {
      const path = await invoke<string>("session_recovery_dir");
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(path);
    }),
    exportDrafts: () => recoveryAction(async () => {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const path = await save({title: "Export open drafts", defaultPath: "BusterMark-recovery.json"});
      if (!path) return;
      const drafts = store.tabs.filter(tab => tab.type === "file").map(tab => ({name: tab.name, path: tab.path, text: engines.get(tab.id)?.getText() ?? store.fileTexts[tab.id] ?? ""}));
      await invoke("write_selected_file", {path, content: JSON.stringify({version: 1, drafts}, null, 2), mustExist: false});
      showInfo("Open drafts exported. Previous session backups remain in the recovery folder.");
    }),
    startFresh: () => recoveryAction(async () => {
      const { confirm } = await import("@tauri-apps/plugin-dialog");
      if (!await confirm("Keep the previous session and its backups in the recovery folder, then start saving this workspace as a new session?", {title: "Start a new recovery session", kind: "warning"})) return;
      await invoke("archive_recovery_session");
      actions.finishSessionRestore();
      setStore("sessionRestoreFailed", false);
      await actions.saveSessionNow(true);
    }),
  };

  // ── Build context value ─────────────────────────────────────

  const ctx: BusterContextValue = { recovery, store, setStore, engines, actions, commands, writing, appearance, formatting, search, assistant, backgrounds, colorSchemes, printing };

  return (
    <BusterContext.Provider value={ctx}>
      <Show when={initialized()} fallback={<div role="status">Restoring your workspace…</div>}>
        {props.children}
      </Show>
    </BusterContext.Provider>
  );
};

export default BusterProvider;
