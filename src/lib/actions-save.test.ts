import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "solid-js/store";
import { createEditorEngine } from "../editor/engine";
import { createSaveActions } from "./actions-save";
import type { BusterStoreState } from "./store-types";
import type { EngineMap } from "./buster-context";
import { watchFile, unwatchFile } from "./ipc";
import { save } from "@tauri-apps/plugin-dialog";
import { writeSelectedFile as writeTextFile } from "./ipc";

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeTextFile: vi.fn(async () => {}) }));
vi.mock("./ipc", () => ({ writeSelectedFile: vi.fn(async () => {}), resolveFilePath: vi.fn(async (path: string) => path), writeFile: vi.fn(), watchFile: vi.fn(async () => {}), unwatchFile: vi.fn(async () => {}) }));
vi.mock("./notify", () => ({ showError: vi.fn(), showSuccess: vi.fn() }));
vi.mock("../ui/SidebarTree", () => ({ setRefreshDir: vi.fn() }));

function fixture(canSave: (id: string) => boolean = () => true) {
  const engine = createEditorEngine("first line  \nsecond line\n");
  engine.markDirty();
  const [store, setStore] = createStore({ workspaceRoot: null, activeTabId: "file_1", tabs: [
    { id: "file_1", type: "file", name: "Draft.md", path: "/notes/Draft.md", dirty: true },
  ], settings: { language_settings: {} } } as BusterStoreState);
  const engines = { get: () => engine } as unknown as EngineMap;
  const actions = createSaveActions(store, setStore, engines, () => store.tabs[0], vi.fn(),
    vi.fn(), new Map(), canSave);
  return { engine, store, actions };
}

beforeEach(() => vi.clearAllMocks());

describe("writing document saves", () => {
  it("round-trips grapheme edits and undo through save and UTF-8 reload", async () => {
    const { engine, actions } = fixture();
    const original = "cafe\u0301 😀 🇺🇸 👩🏽‍💻\r\nnext";
    engine.loadText(original);
    engine.setCursor({ line: 0, col: "cafe\u0301 😀 🇺🇸 👩🏽‍💻".length });
    engine.backspace();
    await actions.saveTab("file_1");
    const saved = vi.mocked(writeTextFile).mock.calls[0][1];
    expect(saved).toBe("cafe\u0301 😀 🇺🇸 \nnext");
    const reloaded = createEditorEngine(new TextDecoder().decode(new TextEncoder().encode(saved)));
    expect(reloaded.getText()).toBe("cafe\u0301 😀 🇺🇸 \nnext");
    expect(reloaded.lineEnding()).toBe("LF");
    engine.undo();
    await actions.saveTab("file_1");
    expect(writeTextFile).toHaveBeenLastCalledWith("/notes/Draft.md", original.replace(/\r\n/g, "\n"), false);
  });
  it("blocks saves for unresolved external changes and preserves the dirty buffer", async () => {
    const { engine, actions } = fixture(() => false);
    await expect(actions.saveTab("file_1")).rejects.toThrow("external file change");
    expect(writeTextFile).not.toHaveBeenCalled();
    expect(engine.dirty()).toBe(true);
  });
  it("rechecks conflict protection after asynchronous save preparation", async () => {
    let checks = 0;
    const { engine, actions } = fixture(() => ++checks === 1);
    await expect(actions.saveTab("file_1")).rejects.toThrow("external file change");
    expect(writeTextFile).not.toHaveBeenCalled();
    expect(engine.dirty()).toBe(true);
  });
  it("preserves Markdown hard breaks and the final newline", async () => {
    const { engine, actions } = fixture();
    await actions.saveTab("file_1");
    expect(writeTextFile).toHaveBeenCalledWith("/notes/Draft.md", "first line  \nsecond line\n", false);
    expect(engine.getText()).toBe("first line  \nsecond line\n");
    expect(engine.dirty()).toBe(false);
  });

  it("keeps edits made while a disk write is pending dirty", async () => {
    let release!: () => void;
    vi.mocked(writeTextFile).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const { engine, store, actions } = fixture();
    const pending = actions.saveTab("file_1");
    await vi.waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    engine.insert("New writing: ");
    release();
    await pending;
    expect(engine.dirty()).toBe(true);
    expect(store.tabs[0].dirty).toBe(true);
    expect(engine.getText()).toContain("New writing: ");
  });
  it("keeps a draft dirty for recovery if a conflict arrives during an in-flight save", async () => {
    let release!: () => void;
    let allowed = true;
    vi.mocked(writeTextFile).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const { engine, store, actions } = fixture(() => allowed);
    const pending = actions.saveTab("file_1");
    await vi.waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    allowed = false;
    release();
    await pending;
    expect(engine.dirty()).toBe(true);
    expect(store.tabs[0].dirty).toBe(true);
    await expect(actions.saveTab("file_1")).rejects.toThrow("external file change");
    expect(writeTextFile).toHaveBeenCalledOnce();
  });
  it("waits for a queued save and writes edits made during the previous save", async () => {
    let release!: () => void;
    vi.mocked(writeTextFile).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const { engine, actions } = fixture();
    const first = actions.saveTab("file_1");
    await vi.waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    engine.insert("latest ");
    let finished = false;
    const second = actions.saveTab("file_1").then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    expect(writeTextFile).toHaveBeenCalledOnce();
    release();
    await Promise.all([first, second]);
    expect(writeTextFile).toHaveBeenLastCalledWith("/notes/Draft.md", engine.getText(), false);
    expect(writeTextFile).toHaveBeenCalledTimes(2);
    expect(engine.dirty()).toBe(false);
  });

  it("allows a queued retry after a failed save without hiding the first failure", async () => {
    vi.mocked(writeTextFile).mockRejectedValueOnce(new Error("disk full"));
    const { engine, actions } = fixture();
    const first = actions.saveTab("file_1");
    const second = actions.saveTab("file_1");
    await expect(first).rejects.toThrow("disk full");
    await second;
    expect(writeTextFile).toHaveBeenCalledTimes(2);
    expect(engine.dirty()).toBe(false);
  });

  it("reports saving, preserves a detailed failure, and clears it after retry", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(writeTextFile).mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
    const { store, engine, actions } = fixture();
    const pending = actions.saveTab("file_1");
    const rejected = expect(pending).rejects.toThrow("disk quota exceeded");
    await vi.waitFor(() => expect(store.tabs[0].saveState).toBe("saving"));
    fail(new Error("disk quota exceeded")); await rejected;
    expect(store.tabs[0]).toMatchObject({saveState:"failed",saveError:"disk quota exceeded",dirty:true});
    expect(engine.dirty()).toBe(true);
    await actions.saveTab("file_1");
    expect(store.tabs[0]).toMatchObject({saveState:"saved",saveError:undefined,dirty:false});
  });

  it("moves file watcher ownership after Save As", async () => {
    vi.mocked(save).mockResolvedValueOnce("/notes/Renamed.md");
    const { store, actions } = fixture();
    await actions.handleSaveAs();
    expect(store.tabs[0].path).toBe("/notes/Renamed.md");
    expect(unwatchFile).toHaveBeenCalledWith("/notes/Draft.md");
    expect(watchFile).toHaveBeenCalledWith("/notes/Renamed.md");
  });

});
