import { Show } from "solid-js";
import { useBuster } from "../lib/buster-context";
import { autoSaveDelay } from "../lib/note-save-policy";

export default function SaveStatus() {
  const {store, actions} = useBuster();
  const tab = () => store.tabs.find(t => t.id === store.activeTabId && t.type === "file");
  const label = () => {
    const t = tab(); if (!t) return "";
    if (store.extChangeTabId === t.id) return "Saving paused — review the external change";
    if (t.saveState === "failed") return `Save failed: ${t.saveError}`;
    if (t.saveState === "saving") return "Saving…";
    if (!t.path) return "Unsaved draft — choose Save to select a location";
    const policy = autoSaveDelay(store.settings, t.path, store.notesRoot) === null ? "Manual save" : "Autosave on";
    return `${t.dirty ? "Unsaved changes" : "Saved"} · ${policy}`;
  };
  return <Show when={tab()}>{t => <div class="save-status">
    <span role={t().saveState === "failed" ? "alert" : "status"}>{label()}</span>
    <span class="save-location" title={t().displayPath || t().path}>{t().displayPath || t().path}</span>
    <Show when={t().saveState === "failed"}><button onClick={() => void actions.saveTab(t().id).catch(() => {})}>Retry save</button><button onClick={() => void actions.handleSaveAs()}>Save As…</button></Show>
  </div>}</Show>;
}
