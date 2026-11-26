// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createComponent } from "solid-js";
import { render } from "solid-js/web";
import AiSettingsPanel from "./AiSettingsPanel";
import { aiProvidersStatus } from "../lib/ai-oneshot";
import type { AppSettings } from "../lib/ipc";
vi.mock("../lib/ai-oneshot", async imp => ({...await imp<any>(), aiProvidersStatus:vi.fn()}));
vi.mock("./WebSearchSettings", () => ({WebSearchSettings: () => null}));
vi.mock("@tauri-apps/plugin-opener", () => ({openUrl:vi.fn(async () => {})}));
let dispose: () => void;
afterEach(() => {dispose?.();document.body.replaceChildren();vi.resetAllMocks();});
it("shows status failure and a working retry instead of checking forever", async () => {
  vi.mocked(aiProvidersStatus).mockRejectedValueOnce("IPC unavailable").mockResolvedValueOnce([{provider:"codex",installed:false,signedIn:false,detail:null}]);
  dispose=render(() => createComponent(AiSettingsPanel,{settings:{ai_provider:"codex"} as AppSettings,onChange:vi.fn()}),document.body);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("IPC unavailable"));
  expect(document.body.textContent).not.toContain("Checking…");
  expect(document.querySelector('[aria-checked="true"]')?.textContent).toBe("Codex");
  [...document.querySelectorAll("button")].find(b => b.textContent==="Check again")!.click();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Not installed"));
  expect(document.body.textContent).toContain("codex login"); expect(document.querySelector('[role="alert"]')).toBeNull();
});
