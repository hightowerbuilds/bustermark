// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssistantWorkspace } from "./assistant-workspace";
import { readChatArchive, type ChatArchive, type ChatHistoryStorage } from "./chat-history";
import { FeatureCommands, emptyArgs, objectResult } from "./feature-commands";
import type { AssistantTransport, SessionEvent, ToolCall } from "./assistant-transport";
import type { ChatAttachment } from "./chat-attachments";

function transport() {
  let event = (_e: SessionEvent) => {}, call = (_c: ToolCall) => {};
  const api: AssistantTransport = {
    status: vi.fn(async () => ({ installed: true, loggedIn: true, version: "1", authMethod: "claude.ai", subscription: "max", detail: null })),
    send: vi.fn(async () => {}), reset: vi.fn(async () => {}), interrupt: vi.fn(async () => {}),
    toolResult: vi.fn(async () => {}), subscribe: vi.fn(async (e, c) => { event = e; call = c; return () => { event = () => {}; call = () => {}; }; }),
  };
  return { api, emit: (e: SessionEvent) => event(e), call: (c: ToolCall) => call(c) };
}
const sessions: Array<ReturnType<typeof createAssistantWorkspace>> = [];
afterEach(async () => { for (const session of sessions.splice(0)) await session.dispose(); vi.restoreAllMocks(); });
async function harness(initial: unknown = null) {
  let saved = initial;
  const history: ChatHistoryStorage = { load: vi.fn(async () => structuredClone(saved)), save: vi.fn(async archive => { saved = structuredClone(archive); }) };
  const transports = new Map<string, ReturnType<typeof transport>>();
  const commands = new FeatureCommands();
  const write = vi.fn(() => ({}));
  commands.register({ name: "tab rename", description: "Rename", version: 1, effect: "write", inputSchema: emptyArgs, outputSchema: objectResult, examples: [], run: write });
  const make = () => {
    const manager = createAssistantWorkspace({ commands, history, transport: id => {
      const result = transport(); transports.set(id, result); return result.api;
    } }); sessions.push(manager); return manager;
  };
  const manager = make(); await manager.ready;
  return { manager, history, transports, write, make, saved: () => saved as ChatArchive };
}
const done: SessionEvent = { kind: "result", isError: false };

describe("saved assistant conversations", () => {
  it.each<ChatAttachment>([
    { id: "file", kind: "text", name: "Draft.md", text: "# My draft", bytes: 10 },
    { id: "image", kind: "image", name: "Photo.png", mimeType: "image/png", data: "AAAA", width: 1, height: 1, bytes: 3 },
  ])("saves and reloads an attachment-only $kind conversation", async attachment => {
    const h = await harness();
    const id = h.manager.state.activeId;
    await h.manager.send(" \n ", [attachment]);
    h.transports.get(id)!.emit({ kind: "session", sessionId: "session-attachment" });
    h.transports.get(id)!.emit({ kind: "text", text: "I can help with this file." });
    h.transports.get(id)!.emit(done);
    h.manager.setDraft("Please continue");
    await h.manager.flush();
    expect(h.saved().chats[0].title).toBe(attachment.name);
    expect(readChatArchive(h.saved())!.chats[0].entries).toEqual(h.saved().chats[0].entries);
    await h.manager.dispose();
    const restored = h.make(); await restored.ready;
    expect(restored.state.ready).toBe(true);
    expect(restored.state.loadError).toBe("");
    expect(restored.state.activeId).toBe(id);
    expect(restored.state.chats[0].title).toBe(attachment.name);
    expect(restored.state.entries[0]).toMatchObject({ kind: "user", text: "", attachments: [{ kind: attachment.kind, name: attachment.name }] });
    expect(restored.state.entries[1]).toMatchObject({ kind: "assistant", text: "I can help with this file." });
    expect(restored.state.draft).toBe("Please continue");
    await restored.send("Continue");
    expect(h.transports.get(id)!.api.send).toHaveBeenLastCalledWith(expect.objectContaining({ resume: "session-attachment" }));
    h.transports.get(id)!.emit(done);
  });

  it("repairs an existing blank title while preserving every conversation and manual title", async () => {
    const h = await harness();
    await h.manager.send("", [{ id: "file", kind: "text", name: "Legacy.md", text: "kept", bytes: 4 }]);
    h.transports.get(h.manager.state.activeId)!.emit(done);
    await h.manager.newChat();
    h.manager.renameChat(h.manager.state.activeId, "My chosen title");
    h.manager.setDraft("Keep this draft too");
    await h.manager.flush();
    await h.manager.dispose();
    const legacy = structuredClone(h.saved());
    legacy.chats[0].title = " \n\t ";
    const recovered = await harness(legacy);
    expect(recovered.manager.state.ready).toBe(true);
    expect(recovered.manager.state.chats).toHaveLength(2);
    await recovered.manager.flush();
    expect(recovered.saved()).toEqual({ ...legacy, chats: [{ ...legacy.chats[0], title: "Legacy.md" }, legacy.chats[1]] });
    expect(legacy.chats[0].title).toBe(" \n\t ");
    const reopened = recovered.make(); await reopened.ready;
    expect(reopened.state.ready).toBe(true);
    expect(reopened.state.draft).toBe("Keep this draft too");
  });

  it("starts a first chat on another CLI with that CLI's default, not the saved Claude model", async () => {
    const stored = new Map([["bustermark.assistant.model", "claude-sonnet-5"]]);
    const storage = { get: (k: string) => stored.get(k) ?? null, set: (k: string, v: string) => { stored.set(k, v); } };
    const history: ChatHistoryStorage = { load: async () => null, save: async () => {} };
    const make = (provider: "claude" | "opencode") => {
      const manager = createAssistantWorkspace({ commands: new FeatureCommands(), history, storage, defaultProvider: () => provider, transport: () => transport().api });
      sessions.push(manager); return manager;
    };
    const opencode = make("opencode"); await opencode.ready;
    expect([opencode.state.provider, opencode.state.model]).toEqual(["opencode", ""]);
    const claude = make("claude"); await claude.ready;
    expect([claude.state.provider, claude.state.model]).toEqual(["claude", "claude-sonnet-5"]);
  });

  it("keeps transcripts, drafts, model choices and Claude sessions separate across switching and restart", async () => {
    const h = await harness(); const a = h.manager.state.activeId;
    await h.manager.send("Plan a garden");
    h.transports.get(a)!.emit({ kind: "session", sessionId: "session-a" });
    h.transports.get(a)!.emit({ kind: "text", text: "Plant herbs." }); h.transports.get(a)!.emit(done);
    h.manager.setDraft("And tomatoes?");
    await h.manager.newChat(); const b = h.manager.state.activeId;
    expect(b).not.toBe(a); expect(h.manager.state.entries).toHaveLength(0); expect(h.manager.state.draft).toBe("");
    h.manager.setModel("claude-haiku-5-5"); h.manager.setDraft("A separate draft");
    h.manager.renameChat(b, "Other ideas");
    await h.manager.switchChat(a);
    expect(h.manager.state.draft).toBe("And tomatoes?");
    expect(h.manager.state.entries[1]).toMatchObject({ text: "Plant herbs." });
    expect(h.manager.state.model).toBe("");
    await h.manager.flush();
    const restored = h.make(); await restored.ready;
    expect(restored.state.activeId).toBe(a);
    expect(restored.state.chats).toHaveLength(2);
    expect(restored.state.chats.find(c => c.id === b)?.title).toBe("Other ideas");
    await restored.send("Continue");
    expect(h.transports.get(a)!.api.send).toHaveBeenLastCalledWith(expect.objectContaining({ resume: "session-a" }));
  });

  it("cancels approvals on switching and ignores late output from the old chat", async () => {
    const h = await harness(); const a = h.manager.state.activeId;
    await h.manager.send("Rename");
    const old = h.transports.get(a)!;
    old.call({ callId: "call-old", name: "tab_rename", input: {} });
    await vi.waitFor(() => expect(h.manager.state.entries.some(e => e.kind === "tool" && e.status === "awaiting")).toBe(true));
    await h.manager.newChat();
    old.emit({ kind: "text", text: "late text" }); old.emit(done);
    h.manager.approve("call-old", true);
    expect(h.write).not.toHaveBeenCalled(); expect(h.manager.state.entries).toHaveLength(0);
    await h.manager.switchChat(a);
    expect(h.manager.state.entries.find(e => e.kind === "tool")).toMatchObject({ status: "cancelled" });
    expect(h.manager.state.entries.some(e => e.kind === "assistant" && e.text.includes("late"))).toBe(false);
  });

  it("persists partial responses and recovers them without streaming or live approvals", async () => {
    const h = await harness(); const id = h.manager.state.activeId;
    await h.manager.send("Continue a draft");
    h.transports.get(id)!.emit({ kind: "text", text: "Partial writing" });
    h.transports.get(id)!.call({ callId: "pending", name: "tab_rename", input: {} });
    await vi.waitFor(() => expect(h.manager.state.entries.some(e => e.kind === "tool" && e.status === "awaiting")).toBe(true));
    await h.manager.flush();
    const archive = readChatArchive(h.saved())!;
    expect(archive.chats[0].entries.find(e => e.kind === "tool")).toMatchObject({ status: "cancelled" });
    expect(archive.chats[0].entries.find(e => e.kind === "assistant")).toMatchObject({ text: "Partial writing", streaming: false });
    expect(archive.chats[0].entries[archive.chats[0].entries.length - 1]).toMatchObject({ kind: "notice" });
  });

  it("keeps history in memory on save failure and saves it on retry", async () => {
    const h = await harness(); h.manager.setDraft("Do not lose this");
    vi.mocked(h.history.save).mockRejectedValueOnce(new Error("disk full"));
    await expect(h.manager.flush()).rejects.toThrow("disk full");
    expect(h.manager.state.saveError).toBe("disk full"); expect(h.manager.state.draft).toBe("Do not lose this");
    await h.manager.flush(); expect(h.manager.state.saveError).toBe("");
    expect(h.saved().chats[0].draft).toBe("Do not lose this");
  });

  it("does not overwrite an invalid archive or allow sending before recovery", async () => {
    const h = await harness({ version: 99, activeId: "", chats: [] });
    expect(h.manager.state.ready).toBe(false); expect(h.manager.state.loadError).toContain("preserved");
    await h.manager.send("Hello"); await expect(h.manager.flush()).rejects.toThrow();
    expect(h.history.save).not.toHaveBeenCalled();
    expect([...h.transports.values()].every(t => vi.mocked(t.api.send).mock.calls.length === 0)).toBe(true);
  });

  it("deletes durably, keeps other chats, and retains a chat when deletion fails", async () => {
    const h = await harness(); const a = h.manager.state.activeId;
    h.manager.setDraft("keep on failure"); await h.manager.newChat(); const b = h.manager.state.activeId;
    vi.mocked(h.history.save).mockRejectedValueOnce(new Error("read only"));
    await h.manager.deleteChat(a);
    expect(h.manager.state.chats.some(c => c.id === a)).toBe(true);
    await h.manager.switchChat(a); expect(h.manager.state.draft).toBe("keep on failure");
    await h.manager.deleteChat(a); expect(h.manager.state.activeId).toBe(b);
    expect(h.saved().chats.map(c => c.id)).toEqual([b]);
    await h.manager.deleteChat(b); expect(h.manager.state.chats).toHaveLength(1);
    expect(h.manager.state.activeId).not.toBe(b);
  });
});

it("checkpoints only changed chats and avoids whole-history serialization per streamed delta", async () => {
  const h=await harness(); await h.manager.send("seed"); h.transports.get(h.manager.state.activeId)!.emit(done); await h.manager.flush();
  const seed=h.saved().chats[0]; await h.manager.dispose();
  const chats=Array.from({length:100},(_,i)=>({...structuredClone(seed),id:`chat-${i}`,entries:Array.from({length:1000},(_,j)=>({id:`entry-${i}-${j}`,kind:"assistant" as const,text:"Long history ".repeat(20),thinking:"",streaming:false}))}));
  const checkpoint=vi.fn(async()=>{}); const t=transport();
  const manager=createAssistantWorkspace({commands:new FeatureCommands(),transport:()=>t.api,history:{load:async()=>({version:1,activeId:"chat-0",chats}),save:vi.fn(),checkpoint}});sessions.push(manager);await manager.ready;
  await manager.flush(); checkpoint.mockClear(); await manager.send("continue");
  const stringify=vi.spyOn(JSON,"stringify"); stringify.mockClear();
  const start=performance.now();
  for(let i=0;i<500;i++) t.emit({kind:"text",text:"word "});
  const elapsed=performance.now()-start;
  expect(stringify).not.toHaveBeenCalled(); stringify.mockRestore();
  await manager.flush(); expect(checkpoint).toHaveBeenCalledTimes(1);
  expect((checkpoint.mock.calls[0] as any)[0].chats.map((c:any)=>c.id)).toEqual(["chat-0"]);
  console.info(`100 chats × 1000 entries, 500 streaming deltas: ${elapsed.toFixed(1)} ms; one changed chat checkpoint`);
});

it("checkpoints the renamed inactive chat rather than only the selected chat",async()=>{
 const h=await harness();await h.manager.newChat();await h.manager.flush();const archive=h.saved();await h.manager.dispose();
 const checkpoint=vi.fn(async (_update: {activeId:string;chats:unknown[]})=>{}),t=transport();
 const manager=createAssistantWorkspace({commands:new FeatureCommands(),transport:()=>t.api,history:{load:async()=>archive,save:vi.fn(),checkpoint}});sessions.push(manager);await manager.ready;await manager.flush();checkpoint.mockClear();
 const inactive=archive.chats.find(c=>c.id!==archive.activeId)!;
 manager.renameChat(inactive.id,"Renamed from history");await manager.flush();
 expect(checkpoint).toHaveBeenCalledTimes(1);expect(checkpoint.mock.calls[0][0].chats).toMatchObject([{id:inactive.id,title:"Renamed from history"}]);
});
