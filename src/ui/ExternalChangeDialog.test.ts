// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { batch, createComponent, createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { render } from "solid-js/web";
import ExternalChangeDialog from "./ExternalChangeDialog";
import { createExternalChanges, type ExternalConflict } from "../lib/external-changes";
import { createEditorEngine } from "../editor/engine";
import { createSaveActions } from "../lib/actions-save";
import { persistSession } from "../lib/session";
import { prepareSessionRestore } from "../lib/session-restore";
import type { EngineMap } from "../lib/buster-context";
import type { BusterStoreState } from "../lib/store-types";
import type { SessionState } from "../lib/ipc";

const io = vi.hoisted(() => ({
  disk: "external version", backup: "", session: null as SessionState | null,
  write: vi.fn(async (_path: string, text: string) => { io.disk = text; }),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeTextFile: io.write }));
vi.mock("../lib/ipc", () => ({ writeSelectedFile: io.write, resolveFilePath: vi.fn(async (path: string) => path),
  writeFile: io.write, watchFile: vi.fn(async () => {}), unwatchFile: vi.fn(async () => {}),
  saveBackupBuffer: vi.fn(async (_path, text) => { io.backup = text; return "backup"; }),
  saveSession: vi.fn(async session => { io.session = session; }),
}));
vi.mock("../lib/notify", () => ({ showError: vi.fn(), showSuccess: vi.fn() }));
vi.mock("./SidebarTree", () => ({ setRefreshDir: vi.fn() }));

let dispose: (() => void) | undefined;
beforeEach(() => { io.disk = "external version"; io.backup = ""; io.session = null; vi.clearAllMocks(); });
afterEach(() => { dispose?.(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

function fixture() {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const engine = createEditorEngine("my unsaved writing");
  engine.markDirty();
  const [store, setStore] = createStore({
    workspaceRoot: null, notesRoot: null, activeTabId: "a",
    tabs: [{ id: "a", type: "file", path: "/Draft.md", name: "Draft.md", dirty: true }],
  } as BusterStoreState);
  const [shown, setShown] = createSignal<ExternalConflict>();
  const changes = createExternalChanges({
    tab: id => store.tabs.find(t => t.id === id), engine: () => engine,
    present: conflict => setShown(conflict ? { ...conflict } : undefined), loaded: vi.fn(),
  });
  const engines = { get: () => engine } as unknown as EngineMap;
  const saves = createSaveActions(store, setStore, engines, () => store.tabs[0], vi.fn(), vi.fn(), new Map(), id => !changes.has(id));
  const root = document.createElement("div"); document.body.append(root);
  dispose = render(() => createComponent(ExternalChangeDialog, {
    get visible() { return !!shown(); },
    get fileName() { return shown()?.name ?? ""; },
    get dismissed() { return shown()?.dismissed ?? false; },
    get revision() { return shown()?.revision ?? 0; },
    get diskText() { return shown()?.text ?? null; },
    get mineText() { return engine.getText(); },
    onResult: changes.resolve,
  }), root);
  changes.receive("a", "Draft.md", io.disk);
  const click = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label)!.click();
  return { root, store, engine, changes, saves, click };
}

describe("external-change dismissal and save protection", () => {
  it.each(["Escape", "backdrop", "Review Later"])("keeps both versions and blocks repeated saves after %s", async dismissal => {
    const f = fixture();
    if (dismissal === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    else if (dismissal === "backdrop") f.root.querySelector<HTMLDivElement>(".dirty-close-overlay")!.click();
    else f.click(dismissal);
    expect(f.root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(f.root.querySelector('[role="status"]')!.textContent).toContain("Saving paused for Draft.md");
    for (let i = 0; i < 3; i++) {
      await expect(f.saves.saveTab("a", { silent: true, requirePath: true })).rejects.toThrow("external file change");
    }
    expect(io.write).not.toHaveBeenCalled();
    expect(io.disk).toBe("external version");
    expect(f.engine.getText()).toBe("my unsaved writing");
    expect(f.engine.dirty()).toBe(true);
    f.click("Review conflict");
    expect(f.root.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(f.changes.has("a")).toBe(true);
  });

  it("allows overwrite only after the explicit Replace Disk with Mine choice", async () => {
    const f = fixture();
    f.click("Review Later");
    f.click("Review conflict");
    f.click("Replace Disk with Mine");
    expect(f.changes.has("a")).toBe(false);
    await f.saves.saveTab("a");
    expect(io.disk).toBe("my unsaved writing");
    expect(io.write).toHaveBeenCalledOnce();
  });

  it("compares readable versions and loads the latest disk text without writing it", () => {
    const f = fixture();
    f.root.querySelector<HTMLDetailsElement>("details")!.open = true;
    expect([...f.root.querySelectorAll("textarea")].map(t => t.value)).toEqual(["my unsaved writing", "external version"]);
    expect([...f.root.querySelectorAll("textarea")].every(t => t.readOnly)).toBe(true);
    f.click("Review Later");
    io.disk = "new external version";
    f.changes.receive("a", "Draft.md", io.disk);
    expect(f.root.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(f.root.querySelectorAll("textarea")[1].value).toBe("new external version");
    f.click("Load Disk Version");
    expect(f.engine.getText()).toBe("new external version");
    expect(f.engine.dirty()).toBe(false);
    expect(io.write).not.toHaveBeenCalled();
    f.engine.undo();
    expect(f.engine.getText()).toBe("my unsaved writing");
  });

  it("refuses an overwrite click from an older rendered conflict", () => {
    const f = fixture();
    batch(() => {
      f.changes.receive("a", "Draft.md", "a newer disk version");
      f.click("Replace Disk with Mine");
    });
    expect(f.changes.has("a")).toBe(true);
    expect(f.root.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(f.engine.getText()).toBe("my unsaved writing");
  });

  it("keeps dialog-content clicks open and disables loading an unavailable disk version", () => {
    const f = fixture();
    f.changes.receive("a", "Draft.md", null);
    f.root.querySelector<HTMLDivElement>(".dirty-close-message")!.click();
    expect(f.root.querySelector('[role="alertdialog"]')).not.toBeNull();
    const load = [...f.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Load Disk Version")!;
    expect(load.disabled).toBe(true);
    load.click();
    expect(f.changes.has("a")).toBe(true);
    expect(f.engine.getText()).toBe("my unsaved writing");
  });

  it("rebuilds save protection from the preserved backup and current disk after restart", async () => {
    const f = fixture();
    f.click("Review Later");
    await persistSession({
      workspaceRoot: null, activeTabId: "a", sidebarVisible: true, sidebarWidth: 220,
      tabs: f.store.tabs, engines: new Map([["a", f.engine]]), fileTexts: {}, scrollPositions: new Map(),
    });
    expect(io.backup).toBe("my unsaved writing");
    io.disk = "changed while closed";
    const restored = await prepareSessionRestore(io.session!, {
      readFile: async () => io.disk, readBackup: async () => io.backup,
    });
    expect(restored.fileTexts.a).toBe("my unsaved writing");
    const reopened = createExternalChanges({
      tab: id => restored.tabs.find(t => t.id === id), engine: () => f.engine,
      present: vi.fn(), loaded: vi.fn(),
    });
    for (const conflict of restored.conflicts) reopened.receive(conflict.tabId, conflict.name, conflict.text);
    const saves = createSaveActions(f.store, () => {}, { get: () => f.engine } as unknown as EngineMap,
      () => f.store.tabs[0], vi.fn(), vi.fn(), new Map(), id => !reopened.has(id));
    await expect(saves.saveTab("a", { silent: true })).rejects.toThrow("external file change");
    expect(io.write).not.toHaveBeenCalled();
    expect(io.disk).toBe("changed while closed");
  });
});
