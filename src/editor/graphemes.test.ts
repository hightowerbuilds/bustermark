import { describe, expect, it, vi } from "vitest";
import { createEditorEngine, computeDisplayRows } from "./engine";
import { graphemeBoundaries } from "./graphemes";
import { colToPixel, pixelToCol, stringDisplayWidth } from "./text-measure";
import { wordSelectionBounds } from "./word-selection";
import { handleEditorKeyDown, type KeyboardDeps } from "./editor-keyboard";
import { WebGLTextContext } from "./webgl-text";

const clusters = ["😀", "e\u0301", "🇺🇸", "👩🏽‍💻", "👨‍👩‍👧‍👦", "❤️", "1️⃣", "한"];
const pos = (col: number, line = 0) => ({ line, col });

describe.each(clusters)("grapheme editing: %s", cluster => {
  it("moves and extends selection over a whole visible character using UTF-16 offsets", () => {
    const engine = createEditorEngine(`a${cluster}b`);
    engine.setCursor(pos(1));
    engine.moveCursor("right", true);
    expect(engine.cursor()).toEqual(pos(1 + cluster.length));
    expect(engine.getOrderedSelection()).toEqual({ from: pos(1), to: pos(1 + cluster.length) });
    engine.moveCursor("left", true);
    expect(engine.cursor()).toEqual(pos(1));
    engine.setCursor(pos(1 + cluster.length));
    engine.moveCursor("left", true);
    expect(engine.sel()).toEqual({ anchor: pos(1 + cluster.length), head: pos(1) });
    engine.insert("X");
    expect(engine.getText()).toBe("aXb");
    engine.undo();
    expect(engine.getText()).toBe(`a${cluster}b`);
    expect(engine.sel()).toEqual({ anchor: pos(1 + cluster.length), head: pos(1) });
    engine.redo();
    expect(engine.getText()).toBe("aXb");
  });

  it.each(["backspace", "deleteForward"] as const)("%s deletes one cluster and undo restores it", method => {
    const engine = createEditorEngine(`a${cluster}b`);
    const cursor = pos(method === "backspace" ? 1 + cluster.length : 1);
    engine.setCursor(cursor);
    engine[method]();
    expect(engine.getText()).toBe("ab");
    expect(engine.cursor()).toEqual(pos(1));
    engine.undo();
    expect(engine.getText()).toBe(`a${cluster}b`);
    expect(engine.cursor()).toEqual(cursor);
    engine.redo();
    expect(engine.getText()).toBe("ab");
  });

  it("never places mouse, vertical, or programmatic carets inside a cluster", () => {
    const text = `a${cluster}b`;
    const valid = [0, 1, 1 + cluster.length, 2 + cluster.length];
    const engine = createEditorEngine(`xx\n${text}\nxx`);
    engine.setCursor(pos(2));
    engine.moveCursor("down", true);
    expect(valid).toContain(engine.cursor().col);
    engine.moveCursor("down");
    expect(engine.cursor()).toEqual(pos(2, 2)); // sticky target survives snapping
    for (let col = 1; col < 1 + cluster.length; col++) {
      engine.setCursor(pos(col, 1));
      expect(valid).toContain(engine.cursor().col);
    }
    for (let x = 0; x < stringDisplayWidth(text) * 8; x++) {
      expect(valid).toContain(pixelToCol(text, x, 8));
    }
    for (const col of valid) expect(pixelToCol(text, colToPixel(text, col, 8), 8)).toBe(col);
  });

  it("wraps without splitting clusters, including whitespace with combining marks", () => {
    const text = (`abcdefghi${cluster} \u0301`).repeat(4);
    const rows = computeDisplayRows([text], 8, 98, true, 0);
    const boundaries = graphemeBoundaries(text);
    expect(rows.map(row => row.text).join("")).toBe(text);
    for (const row of rows) {
      expect(boundaries).toContain(row.startCol);
      expect(boundaries).toContain(row.startCol + row.text.length);
    }
  });
});

it("expands partial forward and backward selections to whole graphemes", () => {
  const engine = createEditorEngine("a👩🏽‍💻b");
  engine.setSelection(pos(2), pos(4));
  expect(engine.getOrderedSelection()).toEqual({ from: pos(1), to: pos(8) });
  engine.setSelection(pos(4), pos(2));
  expect(engine.sel()).toEqual({ anchor: pos(8), head: pos(1) });
  engine.backspace();
  expect(engine.getText()).toBe("ab");
});

it("double-clicks select whole emoji and accented words", () => {
  for (const cluster of clusters.slice(0, 7)) {
    for (let col = 0; col < cluster.length; col++) {
      expect(wordSelectionBounds(` ${cluster} `, col + 1)).toEqual({ start: 1, end: cluster.length + 1 });
    }
  }
  expect(wordSelectionBounds("cafe\u0301 noir", 4)).toEqual({ start: 0, end: 5 });
});

it("word movement advances across emoji, punctuation and Unicode words", () => {
  const engine = createEditorEngine("👩🏽‍💻 cafe\u0301! 中文");
  engine.moveWord("right", true);
  expect(engine.cursor()).toEqual(pos(8));
  engine.moveWord("right", true);
  expect(engine.cursor()).toEqual(pos(13));
  engine.moveWord("right");
  expect(engine.cursor()).toEqual(pos(15));
  engine.moveWord("right");
  expect(engine.cursor()).toEqual(pos(17));
  engine.deleteWordBackward();
  expect(engine.getText()).toBe("👩🏽‍💻 cafe\u0301! ");
  engine.moveWord("left");
  engine.moveWord("left");
  expect(engine.cursor()).toEqual(pos(8));
});

it("keeps carets on boundaries after a newline deletion joins clusters", () => {
  for (const method of ["backspace", "deleteForward"] as const) {
    const engine = createEditorEngine("e\n\u0301!");
    engine.setCursor(method === "backspace" ? pos(0, 1) : pos(1));
    engine[method]();
    expect(engine.getText()).toBe("e\u0301!");
    expect(engine.cursor()).toEqual(pos(2));
    engine.backspace();
    expect(engine.getText()).toBe("!");
  }
});

it("places the insertion caret after a newly joined combining sequence", () => {
  const engine = createEditorEngine("\u0301\u0302\u0303!");
  engine.insert("e");
  expect(engine.getText()).toBe("e\u0301\u0302\u0303!");
  expect(engine.cursor()).toEqual(pos(4));
  engine.backspace();
  expect(engine.getText()).toBe("!");
});

it("adjusts forward-delete and multiline insertion cursors for subsequent edits", () => {
  const engine = createEditorEngine("😀a🇺🇸b");
  engine.setCursor(pos(0)); engine.addCursor(pos(3));
  engine.deleteForward();
  expect(engine.getText()).toBe("ab");
  expect(engine.getCursors()).toEqual([pos(0), pos(1)]);
  engine.insert("👩🏽‍💻\n");
  expect(engine.getText()).toBe("👩🏽‍💻\na👩🏽‍💻\nb");
  expect(engine.getCursors()).toEqual([pos(0, 1), pos(0, 2)]);
});

it("adjusts multicursor positions for consecutive Unicode edits and undo", () => {
  const engine = createEditorEngine("😀a👩🏽‍💻b");
  engine.setCursor(pos(2));
  engine.addCursor(pos(10));
  engine.beginUndoGroup(); engine.backspace(); engine.endUndoGroup();
  expect(engine.getText()).toBe("ab");
  expect(engine.getCursors()).toEqual([pos(0), pos(1)]);
  engine.beginUndoGroup(); engine.insert("🇺🇸"); engine.endUndoGroup();
  expect(engine.getText()).toBe("🇺🇸a🇺🇸b");
  expect(engine.getCursors()).toEqual([pos(4), pos(9)]);
  engine.undo();
  expect(engine.getCursors()).toEqual([pos(0), pos(1)]);
  engine.undo();
  expect(engine.getText()).toBe("😀a👩🏽‍💻b");
  expect(engine.getCursors()).toEqual([pos(2), pos(10)]);
});

it("maps wrapped vertical selection and hit testing to grapheme boundaries", () => {
  const engine = createEditorEngine("123456789👩🏽‍💻abcdefghijkl");
  engine.setCursor(pos(2));
  engine.moveCursorByDisplayRow("down", true, 8, 98, true, 0);
  expect(engine.cursor()).toEqual(pos(9));
  expect(engine.getOrderedSelection()).toEqual({ from: pos(2), to: pos(9) });
  const rect = { left: 0, top: 0 } as DOMRect;
  const hit = engine.posFromPixel(16, 24, rect, 0, 14, false, true, 98,
    { charWidth: 8, lineHeight: 22, gutterWidth: 0 });
  expect(hit).toEqual(pos(16));
});

it("preserves exact UTF-16 source ranges for search and rich-editor transactions", () => {
  const engine = createEditorEngine("a😀e\u0301");
  expect(engine.findAll("😀")).toEqual([{ line: 0, start_col: 1, end_col: 3 }]);
  engine.replaceDocument("e\u0301", { anchor: pos(1), head: pos(1) });
  expect(engine.cursor()).toEqual(pos(1));
  engine.deleteRange(pos(1), pos(2)); // explicit source edit can target a combining mark
  expect(engine.getText()).toBe("e");
});

it("routes real arrow/delete key handling through grapheme-safe operations", () => {
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  try {
    const engine = createEditorEngine("👩🏽‍💻x");
    const deps = { engine, isComposing: () => false, ensureCursorVisible: vi.fn(),
      scheduleRender: vi.fn(), hiddenInput: () => undefined, languagePath: () => "note.txt" } as unknown as KeyboardDeps;
    const key = (value: string, shiftKey = false) => handleEditorKeyDown({ key: value, shiftKey, preventDefault: vi.fn() } as unknown as KeyboardEvent, deps);
    key("ArrowRight", true);
    expect(engine.getOrderedSelection()).toEqual({ from: pos(0), to: pos(7) });
    key("Backspace");
    expect(engine.getText()).toBe("x");
    engine.undo(); engine.clearSelection(); engine.setCursor(pos(0));
    key("Delete");
    expect(engine.getText()).toBe("x");
  } finally { vi.unstubAllGlobals(); }
});

it("queues complete graphemes in the GPU atlas with matching cell advances", () => {
  const getGlyph = vi.fn((_text: string, _color: string) => ({ x: 0, y: 0, w: 16, h: 20 }));
  const addChar = vi.fn();
  const context = { atlas: { getGlyph, baseline: 16 }, renderer: { addChar } } as unknown as WebGLTextContext;
  WebGLTextContext.prototype.queueText.call(context, "e\u0301👩🏽‍💻!", 0, 0, "white", 8);
  expect(getGlyph.mock.calls.map(call => call[0])).toEqual(["e\u0301", "👩🏽‍💻", "!"]);
  expect(addChar.mock.calls.map(call => call[0])).toEqual([-1, 7, 23]);
});
