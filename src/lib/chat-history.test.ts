import { describe, expect, it } from "vitest";
import { automaticChatTitle, readChatArchive, type ChatArchive } from "./chat-history";
import type { AssistantEntry } from "./assistant";

function archive(title = ""): ChatArchive {
  return { version: 1, activeId: "chat-1", chats: [{
    id: "chat-1", title, titleEdited: false, createdAt: 1, updatedAt: 2,
    provider: "claude", model: "", effort: "high", draft: "next question",
    entries: [{ id: "user-1", kind: "user", text: "", attachments: [{ kind: "text", name: "Notes.md" }] }],
    usage: { input: 10, output: 20, cacheRead: 0 }, sessionId: "session-1", lastTurnMs: 5, inFlight: false,
  }] };
}

describe("chat titles and legacy recovery", () => {
  it("prefers message text, normalizes whitespace and bounds automatic titles", () => {
    const entries = archive().chats[0].entries;
    Object.assign(entries[0], { text: "  Compare\n these files  " });
    expect(automaticChatTitle(entries)).toBe("Compare these files");
    Object.assign(entries[0], { text: "a".repeat(100) });
    expect(automaticChatTitle(entries)).toHaveLength(70);
  });

  it("uses multiple attachment names and keeps Unicode names", () => {
    const entries: AssistantEntry[] = [{ id: "u", kind: "user", text: " ", attachments: [
      { kind: "text", name: "  Café\nnotes.md " }, { kind: "image", name: "東京 📝.png" },
    ] }];
    expect(automaticChatTitle(entries)).toBe("Café notes.md, 東京 📝.png");
    Object.assign(entries[0], { attachments: [{ kind: "text", name: "a".repeat(69) + "📝.md" }] });
    expect(automaticChatTitle(entries)).toBe("a".repeat(69) + "📝");
  });

  it.each([undefined, [], [{ kind: "text", name: " \t " }]].map(attachments => ({ attachments })))(
    "recovers a blank title with a fallback when attachment names are unavailable: $attachments", ({ attachments }) => {
      const source = archive();
      Object.assign(source.chats[0].entries[0], { attachments });
      expect(readChatArchive(source)!.chats[0].title).toBe("New chat");
      expect(source.chats[0].title).toBe("");
    });

  it("preserves custom titles exactly and leaves the input archive untouched", () => {
    const source = archive("  My chosen title  ");
    source.chats[0].titleEdited = true;
    expect(readChatArchive(source)).toEqual(source);
    source.chats[0].title = "\n\t";
    const restored = readChatArchive(source)!;
    expect(restored.chats[0]).toEqual({ ...source.chats[0], title: "Notes.md" });
    expect(source.chats[0].title).toBe("\n\t");
    expect(readChatArchive(restored)).toEqual(restored);
  });

  it("uses message text for old blank titles and a fallback for empty chats", () => {
    const source = archive();
    Object.assign(source.chats[0].entries[0], { text: "A saved question" });
    expect(readChatArchive(source)!.chats[0].title).toBe("A saved question");
    source.chats[0].entries = [];
    expect(readChatArchive(source)!.chats[0].title).toBe("New chat");
  });

  it("does not let blank-title recovery excuse a damaged transcript or wrong title type", () => {
    const source = archive();
    Object.assign(source.chats[0].entries[0], { text: 42 });
    expect(() => readChatArchive(source)).toThrow("preserved");
    for (const title of [null, undefined, 42, {}]) {
      const malformed = archive(); Object.assign(malformed.chats[0], { title });
      expect(() => readChatArchive(malformed)).toThrow("preserved");
    }
    const duplicate = archive(); duplicate.chats.push(structuredClone(duplicate.chats[0]));
    expect(() => readChatArchive(duplicate)).toThrow("preserved");
  });
});
