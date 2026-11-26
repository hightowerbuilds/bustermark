import { describe, expect, it, vi } from "vitest";
import { createExternalChanges } from "./external-changes";
import { createEditorEngine } from "../editor/engine";
import type { Tab } from "./tab-types";
function fixture() {
  const tabs = new Map(["a", "b"].map(id => [id, { id, path: `/${id}.md`, name: id, type: "file" } as Tab]));
  const engines = new Map(["a", "b"].map(id => [id, createEditorEngine(`my ${id}`)]));
  const present = vi.fn(), loaded = vi.fn();
  const changes = createExternalChanges({ tab: id => tabs.get(id), engine: id => engines.get(id), present, loaded });
  return { tabs, engines, present, loaded, changes };
}
describe("external edit conflicts", () => {
  it("keeps dismissed conflicts protected and reviews queued notes without redirecting a choice", () => {
    const { changes, engines, present } = fixture();
    changes.receive("a", "A", "disk a");
    changes.receive("b", "B", "disk b");
    changes.resolve("dismiss");
    expect(changes.has("a")).toBe(true);
    expect(present).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: "b", dismissed: false }));
    changes.resolve("load-disk");
    expect(engines.get("b")!.getText()).toBe("disk b");
    expect(engines.get("a")!.getText()).toBe("my a");
    expect(present).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: "a", dismissed: true }));
    changes.resolve("review");
    expect(present).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: "a", dismissed: false }));
    expect(changes.has("a")).toBe(true);
  });

  it("reopens newer disk changes and refuses a decision from an older dialog", () => {
    const { changes, engines, present } = fixture();
    changes.receive("a", "A", "disk v1");
    const firstRevision = present.mock.lastCall![0].revision;
    changes.resolve("dismiss", firstRevision);
    changes.receive("a", "A", "disk v2");
    changes.resolve("keep-mine", firstRevision);
    changes.resolve("load-disk", firstRevision);
    expect(changes.has("a")).toBe(true);
    expect(engines.get("a")!.getText()).toBe("my a");
    expect(present).toHaveBeenLastCalledWith(expect.objectContaining({ text: "disk v2", dismissed: false }));
    changes.resolve("load-disk", present.mock.lastCall![0].revision);
    expect(engines.get("a")!.getText()).toBe("disk v2");
  });

  it("does not turn an unavailable disk version into an empty document", () => {
    const { changes, engines } = fixture();
    changes.receive("a", "A", null);
    changes.resolve("load-disk");
    expect(changes.has("a")).toBe(true);
    expect(engines.get("a")!.getText()).toBe("my a");
    changes.resolve("dismiss");
    expect(changes.has("a")).toBe(true);
  });

  it("queues conflicts, protects every pending note, and loads the newest disk text with undo", () => {
    const { changes, engines, present } = fixture();
    changes.receive("a", "A", "disk a"); changes.receive("b", "B", "disk b");
    changes.receive("a", "A", "newest a");
    expect(present).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: "a", text: "newest a" }));
    expect(changes.has("a")).toBe(true); expect(changes.has("b")).toBe(true);
    changes.resolve("load-disk");
    expect(engines.get("a")!.getText()).toBe("newest a");
    engines.get("a")!.undo();
    expect(engines.get("a")!.getText()).toBe("my a");
    expect(engines.get("a")!.dirty()).toBe(true);
    expect(changes.has("a")).toBe(false); expect(changes.has("b")).toBe(true);
    expect(present).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: "b" }));
    changes.resolve("keep-mine");
    expect(engines.get("b")!.getText()).toBe("my b");
    expect(present).toHaveBeenLastCalledWith(undefined);
    engines.forEach(engine => engine.dispose());
  });
  it("does not apply an old disk snapshot after Save As or redirect a choice to another note", () => {
    const { changes, tabs, engines } = fixture();
    changes.receive("a", "A", "old disk"); changes.receive("b", "B", "disk b");
    tabs.get("a")!.path = "/renamed.md";
    changes.resolve("load-disk");
    expect(engines.get("a")!.getText()).toBe("my a");
    expect(engines.get("b")!.getText()).toBe("my b");
    expect(changes.has("a")).toBe(false);
    tabs.delete("b"); changes.sync();
    expect(changes.has("b")).toBe(false);
    engines.forEach(engine => engine.dispose());
  });
});
