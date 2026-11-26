// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { batch, createComponent, createSignal } from "solid-js";
import { render } from "solid-js/web";
import { createEditorEngine, type EditorEngine } from "../editor/engine";
import FindReplace from "./FindReplace";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function fixture(text = "a quiet morning") {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const original = createEditorEngine(text);
  const [engine, setEngine] = createSignal<EditorEngine | null>(original);
  const [documentId, setDocumentId] = createSignal<string | null>("first");
  const [visible, setVisible] = createSignal(true);
  const onMatchesChange = vi.fn();
  const onCurrentIdxChange = vi.fn();
  const onJumpTo = vi.fn((line: number, col: number) => engine()?.setCursor({ line, col }));
  const root = document.createElement("div");
  document.body.append(root);
  dispose = render(() => createComponent(FindReplace, {
    get engine() { return engine(); },
    get documentId() { return documentId(); },
    get visible() { return visible(); },
    onClose: () => setVisible(false), onMatchesChange, onCurrentIdxChange, onJumpTo,
  }), root);
  const click = (title: string) => root.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!.click();
  const type = (placeholder: string, value: string) => {
    const input = root.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
    input.value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  };
  click("Toggle replace");
  type("Find", "quiet");
  type("Replace", "REPLACED");
  const switchTo = (next: EditorEngine | null, id = "second") => batch(() => {
    setDocumentId(id);
    setEngine(next);
  });
  return { original, root, click, type, switchTo, setEngine, setDocumentId, setVisible,
    onMatchesChange, onCurrentIdxChange, onJumpTo,
    count: () => root.querySelector(".find-count")!.textContent,
  };
}

describe("Find/Replace document ownership", () => {
  it.each(["Replace", "Replace all"])("does not apply %s coordinates from another tab", action => {
    const f = fixture();
    const next = createEditorEngine("Different ideas deserve room to breathe.");
    f.switchTo(next);
    expect(f.count()).toBe("No results");
    expect(f.onMatchesChange).toHaveBeenLastCalledWith([]);
    f.click(action);
    expect(next.getText()).toBe("Different ideas deserve room to breathe.");
    expect(f.original.getText()).toBe("a quiet morning");
  });

  it.each(["Replace", "Replace all"])("uses the new tab's offsets for %s even at the same revision", action => {
    const f = fixture();
    const next = createEditorEngine("A longer quiet evening");
    f.switchTo(next);
    f.click(action);
    expect(next.getText()).toBe("A longer REPLACED evening");
    expect(f.original.getText()).toBe("a quiet morning");
  });

  it.each(["Replace", "Replace all"])("refuses %s during a tab switch before effects publish new matches", action => {
    const f = fixture();
    const next = createEditorEngine("Different ideas");
    batch(() => { f.switchTo(next); f.click(action); });
    expect(next.getText()).toBe("Different ideas");
    expect(f.original.getText()).toBe("a quiet morning");
    expect(f.count()).toBe("No results");
  });

  it("guards tab identity even when an editor instance is reused", () => {
    const f = fixture();
    batch(() => { f.setDocumentId("other-tab"); f.click("Replace"); });
    expect(f.original.getText()).toBe("a quiet morning");
  });

  it("refreshes when an editor registers late or is replaced, and clears on removal", () => {
    const f = fixture();
    f.switchTo(null);
    expect(f.count()).toBe("No results");
    const next = createEditorEngine("quiet quiet");
    f.setEngine(next);
    expect(f.count()).toBe("1/2");
    f.setEngine(createEditorEngine("other content"));
    expect(f.count()).toBe("No results");
    f.setEngine(null);
    f.click("Replace all");
    expect(next.getText()).toBe("quiet quiet");
    expect(f.onMatchesChange).toHaveBeenLastCalledWith([]);
  });
});

describe("Find/Replace document revisions", () => {
  it.each(["Replace", "Replace all"])("refreshes shifted offsets before %s without moving the typing cursor", action => {
    const f = fixture();
    f.original.setCursor({ line: 0, col: 0 });
    f.onJumpTo.mockClear();
    f.original.insert("New paragraph\n");
    expect(f.onMatchesChange).toHaveBeenLastCalledWith([{ line: 1, start_col: 2, end_col: 7 }]);
    expect(f.original.cursor()).toEqual({ line: 1, col: 0 });
    expect(f.onJumpTo).not.toHaveBeenCalled();
    f.click(action);
    expect(f.original.getText()).toBe("New paragraph\na REPLACED morning");
  });

  it.each(["Replace", "Replace all"])("refuses stale %s during a batched concurrent edit", action => {
    const f = fixture();
    batch(() => {
      f.original.setCursor({ line: 0, col: 0 });
      f.original.insert("prefix ");
      f.click(action);
    });
    expect(f.original.getText()).toBe("prefix a quiet morning");
    // The refreshed result is usable on the next explicit action.
    f.click(action);
    expect(f.original.getText()).toBe("prefix a REPLACED morning");
  });

  it("refreshes rich-editor transactions, undo, redo and external reloads", () => {
    const f = fixture();
    f.original.replaceDocument("quiet quiet", { anchor: { line: 0, col: 11 }, head: { line: 0, col: 11 } });
    expect(f.count()).toBe("1/2");
    expect(f.original.cursor()).toEqual({ line: 0, col: 11 });
    f.original.undo();
    expect(f.count()).toBe("1/1");
    f.original.redo();
    expect(f.count()).toBe("1/2");
    f.original.loadText("External replacement");
    expect(f.count()).toBe("No results");
    f.click("Replace all");
    expect(f.original.getText()).toBe("External replacement");
  });

  it("publishes only final replacement results and preserves a single undo for Replace All", () => {
    const f = fixture("quiet quiet");
    f.type("Replace", "quiet!");
    f.onMatchesChange.mockClear();
    f.onJumpTo.mockClear();
    f.click("Replace all");
    expect(f.original.getText()).toBe("quiet! quiet!");
    expect(f.count()).toBe("1/2");
    expect(f.onMatchesChange).toHaveBeenCalledTimes(1);
    expect(f.onMatchesChange).toHaveBeenLastCalledWith([
      { line: 0, start_col: 0, end_col: 5 }, { line: 0, start_col: 7, end_col: 12 },
    ]);
    expect(f.onJumpTo).not.toHaveBeenCalled();
    f.original.undo();
    expect(f.original.getText()).toBe("quiet quiet");
  });

  it("searches only the visible active editor and refreshes on reopen", () => {
    const f = fixture();
    const next = createEditorEngine("quiet quiet");
    f.switchTo(next);
    const search = vi.spyOn(next, "findAll");
    f.original.insert("quiet");
    expect(search).not.toHaveBeenCalled();
    f.setVisible(false);
    expect(f.onMatchesChange).toHaveBeenLastCalledWith([]);
    expect(f.onCurrentIdxChange).toHaveBeenLastCalledWith(-1);
    next.loadText("quiet");
    f.click("Replace all");
    expect(next.getText()).toBe("quiet");
    expect(search).not.toHaveBeenCalled();
    f.setVisible(true);
    expect(f.count()).toBe("1/1");
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("refuses navigation and replacement against unpublished search options", () => {
    const f = fixture("quiet QUIET");
    f.click("Next (Enter)");
    expect(f.count()).toBe("2/2");
    f.onJumpTo.mockClear();
    batch(() => {
      f.click("Case sensitive (Alt+C)");
      f.click("Replace");
      f.click("Next (Enter)");
    });
    expect(f.original.getText()).toBe("quiet QUIET");
    expect(f.count()).toBe("1/1");
    expect(f.onJumpTo).toHaveBeenCalledTimes(1); // New query/options deliberately jump to the first result.
    f.click("Regular expression (Alt+R)");
    f.type("Find", "[");
    expect(f.count()).toBe("Bad regex");
    f.click("Replace all");
    expect(f.original.getText()).toBe("quiet QUIET");
  });
});
it.each([
  ["aaaa", "aa", "X", false, "XX", 2],
  ["foobar foobar", "(?<=foo)bar", "X", true, "fooX fooX", 2],
  ["foo foo", "foo(?= |$)", "$&!", true, "foo! foo!", 2],
  ["abc abc", "(?<first>a)(b)c", "$<first>-$2-$$", true, "a-b-$ a-b-$", 2],
  ["😀x", "(?=.)", "|", true, "|😀|x", 2],
  ["abc", "^|$", "!", true, "!abc!", 2],
  ["abc", "b", "$`-$'", true, "aa-cc", 1],
] as const)("replaces from original full context: %s / %s", (source, query, replacement, regex, expected, count) => {
  const f = fixture(source);
  f.type("Find", query); f.type("Replace", replacement);
  if (regex) f.click("Regular expression (Alt+R)");
  f.click("Replace all");
  expect(f.original.getText()).toBe(expected);
  expect(f.root.querySelector('[role="status"]')?.textContent).toContain(`Replaced ${count}`);
  f.original.undo(); expect(f.original.getText()).toBe(source);
});
