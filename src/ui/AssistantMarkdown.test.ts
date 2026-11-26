// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createComponent, createSignal } from "solid-js";
import { render } from "solid-js/web";
import AssistantMarkdown, { sourceUrl } from "./AssistantMarkdown";
import { openUrl } from "@tauri-apps/plugin-opener";
vi.mock("@tauri-apps/plugin-opener", () => ({openUrl: vi.fn(async () => {})}));
let dispose: () => void;
afterEach(() => {dispose?.(); document.body.replaceChildren(); vi.restoreAllMocks();});
it("renders streamed Markdown safely, opens validated sources and copies code", async () => {
  const copy = vi.fn(async () => {}); Object.defineProperty(navigator,"clipboard",{value:{writeText:copy},configurable:true});
  const [text,setText] = createSignal("**Hel");
  dispose=render(() => createComponent(AssistantMarkdown,{get text(){return text();}}),document.body);
  setText('**Hello**\n\n- First\n- Second\n\n```js\nconst a = 1;\n```\n\n[Source](https://example.com/a)\n\n<img src="https://tracker.test/a" onerror="alert(1)">\n\n![tracking](https://tracker.test/pixel)');
  expect(document.querySelector("strong")?.textContent).toBe("Hello"); expect(document.querySelectorAll("li")).toHaveLength(2);
  expect(document.querySelector("img,script,iframe")).toBeNull(); document.querySelector("a")!.click(); expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
  document.querySelector(".as-code button")!.dispatchEvent(new MouseEvent("click",{bubbles:true})); await Promise.resolve(); expect(copy).toHaveBeenCalledWith("const a = 1;");
  for(const url of ["javascript:alert(1)","data:text/html,a","file:///secret","https://user:pass@example.com"]) expect(sourceUrl(url)).toBeNull();
});
