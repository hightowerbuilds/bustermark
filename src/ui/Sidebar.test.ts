// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createComponent, createSignal } from "solid-js";
import { render } from "solid-js/web";
import Sidebar from "./Sidebar";
import { listDirectory, createFile } from "../lib/ipc";
vi.mock("../lib/ipc", () => ({listDirectory: vi.fn(), createFile: vi.fn(), createDirectory: vi.fn(), moveEntry: vi.fn()}));
vi.mock("./SidebarTree", () => ({TreeItem: (p: any) => p.node.name, SidebarContextMenu: () => null, isDragging: () => false, getDragNode: () => null, refreshDir: () => null, setRefreshDir: vi.fn()}));
vi.mock("./CanvasSidebarHeader", () => ({default: (p: any) => { const b = document.createElement("button"); b.textContent = "New file"; b.onclick = p.onNewFile; return b; }}));
let dispose: (() => void) | undefined;
afterEach(() => {dispose?.(); document.body.replaceChildren(); vi.resetAllMocks();});
it("discards old folder reads and exposes a failed refresh with retry", async () => {
  let old!: (v: any) => void;
  vi.mocked(listDirectory).mockImplementationOnce(() => new Promise(r => old = r)).mockResolvedValueOnce([{name:"new.md",path:"/B/new.md",is_dir:false}]);
  const [root, setRoot] = createSignal("/A");
  dispose = render(() => createComponent(Sidebar, {get workspaceRoot() {return root();},onFileSelect: vi.fn()}), document.body);
  setRoot("/B"); await Promise.resolve(); old([{name:"old.md",path:"/A/old.md",is_dir:false}]); await Promise.resolve();
  expect(document.body.textContent).toContain("new.md"); expect(document.body.textContent).not.toContain("old.md");
  vi.mocked(listDirectory).mockRejectedValueOnce("permission denied"); setRoot("/C"); await Promise.resolve();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("permission denied");
  vi.mocked(listDirectory).mockResolvedValueOnce([]);
  [...document.querySelectorAll("button")].find(b => b.textContent === "Refresh folder")!.click(); await Promise.resolve();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});
it("retains the typed name after a failed create and prevents duplicate submissions", async () => {
  vi.mocked(listDirectory).mockResolvedValue([]); vi.mocked(createFile).mockRejectedValue("read only");
  dispose = render(() => createComponent(Sidebar, {workspaceRoot:"/A",onFileSelect:vi.fn()}), document.body);
  document.querySelector("button")!.click(); const input = document.querySelector("input")!; input.value="Draft";
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
  await Promise.resolve(); expect(createFile).toHaveBeenCalledTimes(1); expect(input.isConnected).toBe(true); expect(input.value).toBe("Draft");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("read only");
});
