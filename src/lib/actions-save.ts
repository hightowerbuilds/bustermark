import type { SetStoreFunction } from "solid-js/store";
import type { BusterStoreState } from "./store-types";
import type { EngineMap } from "./buster-context";
import type { Tab } from "./tab-types";
import type { EditorEngine } from "../editor/engine";
import { basename } from "buster-path";
import { writeFile, writeSelectedFile, watchFile, unwatchFile, resolveFilePath } from "./ipc";
import { showError, showSuccess } from "./notify";
import { setRefreshDir } from "../ui/SidebarTree";
import { isNotesPath } from "./notes-storage";

export function createSaveActions(
  store: BusterStoreState,
  setStore: SetStoreFunction<BusterStoreState>,
  engines: EngineMap,
  activeTab: () => Tab | undefined,
  addRecentFile: (path: string, name: string) => void,
  loadFileContent: (path: string) => Promise<{ content: string; fileName: string; filePath: string }>,
  pendingNotes: Map<string, Promise<void>> = new Map(),
  canSave: (tabId: string) => boolean = () => true,
) {
  const savingTabs = new Map<string, Promise<void>>();

  function queueSave(tabId: string, save: () => Promise<void>): Promise<void> {
    // Every caller waits for its own save, including edits made during an earlier write.
    const pending = (savingTabs.get(tabId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      try { await save(); }
      catch (error) { setStore("tabs", t => t.id === tabId, {saveState:"failed", saveError:error instanceof Error ? error.message : String(error)}); throw error; }
    });
    savingTabs.set(tabId, pending);
    const cleanup = () => { if (savingTabs.get(tabId) === pending) savingTabs.delete(tabId); };
    void pending.then(cleanup, cleanup);
    return pending;
  }

  async function writeFileSmart(path: string, content: string, mustExist = false): Promise<void> {
    const root = store.workspaceRoot;
    if (isNotesPath(path, store.notesRoot) || isNotesPath(path, root)) {
      await writeFile(path, content, mustExist);
    } else {
      await writeSelectedFile(path, content, mustExist);
    }
  }

  async function doSave(tab: Tab, engine: EditorEngine, savePath: string, options: { silent?: boolean } = {}): Promise<void> {
    const originalPath = tab.path;
    const displayPath = savePath;
    savePath = await resolveFilePath(savePath);
    if (store.tabs.some(other => other.id !== tab.id && other.type === "file" && other.path === savePath)) {
      throw new Error("That file is already open. Switch to its tab before saving.");
    }
    if (store.tabs.find(current => current.id === tab.id)?.path !== originalPath) return;
    if (!canSave(tab.id)) throw new Error("Resolve the external file change before saving.");
    const text = engine.getText();
    const savedRevision = engine.editSeq();
    setStore("tabs", t => t.id === tab.id, {saveState:"saving", saveError:undefined});
    await writeFileSmart(savePath, text, savePath === tab.path && isNotesPath(savePath, store.notesRoot));
    // A concurrent rename/move/delete must not restore the old file identity.
    const currentTab = store.tabs.find(t => t.id === tab.id);
    if (!currentTab || currentTab.path !== originalPath) return;
    if (engine.editSeq() === savedRevision && canSave(tab.id)) engine.markClean();

    const fileName = basename(savePath);
    setStore("tabs", store.tabs.map(t =>
      t.id === tab.id ? { ...t, path: savePath, displayPath, name: fileName, dirty: engine.dirty(), saveState:"saved" as const, saveError:undefined } : t
    ));

    if (savePath !== originalPath) {
      if (originalPath && !store.tabs.some(t => t.id !== tab.id && t.type === "file" && t.path === originalPath)) {
        unwatchFile(originalPath).catch(() => {});
      }
      watchFile(savePath).catch(() => showError("File watcher failed — external changes may be missed"));
    }

    addRecentFile(savePath, fileName);
    if (!options.silent) showSuccess("Saved");
  }

  function saveTab(tabId: string, options: { silent?: boolean; requirePath?: boolean } = {}) {
    return queueSave(tabId, async () => {
      await pendingNotes.get(tabId);
      if (!canSave(tabId)) throw new Error("Resolve the external file change before saving.");

      const tab = store.tabs.find(t => t.id === tabId);
      if (!tab || tab.type !== "file") return;
      const engine = engines.get(tab.id);
      if (!engine) return;

      let savePath = tab.path;
      if (!savePath) {
        if (options.requirePath) return;
        const { save } = await import("@tauri-apps/plugin-dialog");
        const chosen = await save({
          title: "Save File",
          defaultPath: tab.name.startsWith("Untitled") ? undefined : tab.name,
        });
        if (!chosen) return;
        savePath = chosen;
      }

      await doSave(tab, engine, savePath, options);
    });
  }

  async function handleSave() {
    const tab = activeTab();
    if (!tab || tab.type !== "file") return;
    const engine = engines.get(tab.id);
    if (!engine) return;

    try {
      await saveTab(tab.id);
    } catch (error) { showError(`Failed to save: ${String(error)}`); }
  }

  async function handleSaveAs() {
    const tabId = store.activeTabId;
    if (!tabId) return;
    try {
      await queueSave(tabId, async () => {
        await pendingNotes.get(tabId)?.catch(() => {});
        const tab = store.tabs.find(t => t.id === tabId);
        if (!tab || tab.type !== "file") return;
        const engine = engines.get(tab.id);
        if (!engine) return;

        const { save } = await import("@tauri-apps/plugin-dialog");
        const chosen = await save({ title: "Save As", defaultPath: tab.path || tab.name });
        if (!chosen) return;
        await doSave(tab, engine, chosen);
      });
    } catch (error) { showError(`Failed to save: ${String(error)}`); }
  }

  async function handleSync() {
    if (store.syncing) return;
    setStore("syncing", true);
    try {
      const root = store.workspaceRoot;
      if (root) setRefreshDir(root);

      for (const tab of store.tabs) {
        if (tab.type !== "file" || !tab.path) continue;
        const engine = engines.get(tab.id);
        if (!engine || engine.dirty()) continue;
        try {
          const { content } = await loadFileContent(tab.path);
          if (content !== engine.getText()) engine.loadText(content);
        } catch {
          showError(`Failed to sync ${tab.name}`);
        }
      }
      showSuccess("Synced");
    } catch { showError("Sync failed"); }
    finally { setStore("syncing", false); }
  }

  return { writeFileSmart, handleSave, handleSaveAs, handleSync, saveTab, queueSave };
}
