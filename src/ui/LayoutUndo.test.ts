// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createComponent } from "solid-js";
import { render } from "solid-js/web";
import { FeatureCommands } from "../lib/feature-commands";
import { createWritingAppearance, registerWritingAppearanceCommands } from "../lib/writing-appearance";

const ctx = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../lib/buster-context", () => ({ useBuster: () => ctx.value }));
const { default: LayoutUndo } = await import("./LayoutUndo");
const { default: NoteLayoutSettings } = await import("./NoteLayoutSettings");

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.replaceChildren(); });

function setup() {
  const appearance = createWritingAppearance({ tabIds: () => ["file_1", "file_2"], load: () => null, save: () => {} });
  const commands = new FeatureCommands();
  registerWritingAppearanceCommands(commands, appearance);
  ctx.value = { appearance, commands, store: { settings: {font_size: 14}, tabs: [{ id: "file_1", name: "Mercury.md", type: "file" }, { id: "file_2", name: "Tin.md", type: "file" }] } };
  const root = document.createElement("div"); document.body.append(root);
  const mount = (component: (props: any) => any, props: Record<string, unknown> = {}) => { dispose = render(() => createComponent(component, props), root); };
  const center = () => appearance.apply({ scope: "tab", tabId: "file_1", revision: appearance.state.revision, changes: { alignment: "left", columnWidth: 960 } });
  return { appearance, root, mount, center };
}

describe("Undo for a layout change in the chat", () => {
  it("reverts the change once, then says it was undone", async () => {
    const f = setup();
    const result = JSON.stringify(f.center());
    f.mount(LayoutUndo, { result });
    const button = f.root.querySelector("button")!;
    expect(button.disabled).toBe(false);
    button.click();
    await vi.waitFor(() => expect(f.root.textContent).toBe("Undone"));
    expect(f.appearance.forTab("file_1").alignment).toBe("center");
  });

  it("is disabled once a later layout change has happened", () => {
    const f = setup();
    const result = JSON.stringify(f.center());
    f.appearance.apply({ scope: "tab", tabId: "file_2", revision: f.appearance.state.revision, changes: { lineHeight: 2 } });
    f.mount(LayoutUndo, { result });
    expect(f.root.querySelector("button")!.disabled).toBe(true);
  });
});

describe("Settings › Note layout", () => {
  it("edits and resets a temporary note override independently of defaults", async () => {
    const f = setup(); f.mount(NoteLayoutSettings);
    const scope = f.root.querySelector("select")!;
    scope.value = "tab"; scope.dispatchEvent(new Event("change", {bubbles:true}));
    const width = f.root.querySelector<HTMLInputElement>('input[type="number"]')!;
    width.value = "960"; width.dispatchEvent(new Event("change", {bubbles:true}));
    expect(f.appearance.forTab("file_1").columnWidth).toBe(960);
    expect(f.appearance.forTab("file_2").columnWidth).toBe(760);
    [...f.root.querySelectorAll("button")].find(b=>b.textContent==="Reset this scope")!.click();
    expect(f.appearance.forTab("file_1").columnWidth).toBe(760);
    expect(f.root.textContent).toContain("temporary");
  });
  it("resets saved defaults", () => {
    const f = setup(); f.appearance.apply({scope:"app",revision:0,changes:{lineHeight:1.8}});
    f.mount(NoteLayoutSettings);
    [...f.root.querySelectorAll("button")].find(b=>b.textContent==="Reset this scope")!.click();
    expect(f.appearance.state.app.lineHeight).not.toBe(1.8);
  });
});
