import type { EditorEngine } from "../editor/engine";
import type { Tab } from "./tab-types";
import type { ExternalChangeResult } from "../ui/ExternalChangeDialog";

export interface ExternalConflict {
  tabId: string; path: string; name: string; text: string | null;
  revision: number; dismissed: boolean;
}

/** Keep every unresolved conflict protected from autosave while showing one dialog at a time. */
export function createExternalChanges(deps: {
  tab(id: string): Tab | undefined;
  engine(id: string): EditorEngine | undefined;
  present(conflict: ExternalConflict | undefined): void;
  loaded(id: string): void;
}) {
  const pending = new Map<string, ExternalConflict>();
  let revision = 0;
  let displayed: ExternalConflict | undefined;
  function sync() {
    for (const [id, conflict] of pending) {
      if (deps.tab(id)?.path !== conflict.path) pending.delete(id);
    }
    displayed = [...pending.values()].find(conflict => !conflict.dismissed) ?? pending.values().next().value;
    deps.present(displayed);
  }
  return {
    sync,
    has: (id: string) => pending.has(id) && pending.get(id)?.path === deps.tab(id)?.path,
    receive(tabId: string, name: string, text: string | null) {
      const tab = deps.tab(tabId);
      if (!tab) return;
      pending.set(tabId, { tabId, path: tab.path, name, text, revision: ++revision, dismissed: false });
      sync();
    },
    resolve(result: ExternalChangeResult, expectedRevision?: number) {
      // Resolve the displayed entry, never advance to another target before applying the choice.
      const conflict = displayed;
      if (!conflict || (expectedRevision !== undefined && conflict.revision !== expectedRevision)) return;
      if (result === "dismiss" || result === "review") {
        conflict.dismissed = result === "dismiss";
        sync();
        return;
      }
      if (result === "load-disk" && deps.tab(conflict.tabId)?.path === conflict.path) {
        const engine = deps.engine(conflict.tabId);
        if (!engine || conflict.text === null) return;
        engine.beginUndoGroup();
        try {
          engine.replaceDocument(conflict.text.replace(/\r\n/g, "\n"), engine.sel() ?? { anchor: engine.cursor(), head: engine.cursor() });
        } finally { engine.endUndoGroup(); }
        engine.markClean();
        deps.loaded(conflict.tabId);
      }
      pending.delete(conflict.tabId);
      sync();
    },
  };
}
