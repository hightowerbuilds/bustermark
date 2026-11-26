import { applyUiScale } from "./ui-scale";
import type { SetStoreFunction } from "solid-js/store";
import type { BusterStoreState } from "./store-types";
import type { AppSettings } from "./ipc";
import { loadSettings as loadSettingsIpc, saveSettings as saveSettingsIpc } from "./ipc";
import { showError } from "./notify";

import { writeRecentFiles } from "./recent-files";
const MAX_RECENT_FILES = 20;

export function createSettingsActions(
  store: BusterStoreState,
  setStore: SetStoreFunction<BusterStoreState>,
  rebuildPalette: (s: AppSettings) => void,
) {
  let saveQueue = Promise.resolve();
  function updateSettings(newSettings: AppSettings) {
    setStore("settings", newSettings);
    const snapshot = JSON.parse(JSON.stringify(newSettings)) as AppSettings;
    saveQueue = saveQueue.then(() => saveSettingsIpc(snapshot)).catch(error => showError(`Settings were not saved: ${String(error)}`));
    applyUiScale(newSettings.ui_zoom);
    rebuildPalette(newSettings);
  }

  async function initSettings() {
    try {
      const s = await loadSettingsIpc();
      setStore("settings", s);
      applyUiScale(s.ui_zoom);
      rebuildPalette(s);
    } catch (e) { console.warn("Failed to load settings:", e); }
  }

  function addRecentFile(path: string, name: string) {
    const filtered = store.recentFiles.filter(f => f.path !== path);
    const next = [{ path, name }, ...filtered].slice(0, MAX_RECENT_FILES);
    setStore("recentFiles", next);
    writeRecentFiles(next);
  }

  return { updateSettings, initSettings, addRecentFile };
}
