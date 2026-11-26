import { invoke } from "@tauri-apps/api/core";
import { EFFORTS, type AssistantEntry, type AssistantSnapshot } from "./assistant";
import { isAiProvider } from "./ai-oneshot";

export interface SavedChat extends AssistantSnapshot {
  id: string;
  title: string;
  titleEdited: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface ChatArchive { version: 1; activeId: string; chats: SavedChat[] }
export interface ChatHistoryStorage { load(): Promise<unknown>; save(archive: ChatArchive): Promise<void>; checkpoint?(update: {activeId: string; chats: SavedChat[]}): Promise<void> }
export const nativeChatHistory: ChatHistoryStorage = {
  load: () => invoke("chat_history_load"),
  save: history => invoke("chat_history_save", { history }),
  checkpoint: update => invoke("chat_history_checkpoint", { update }),
};

const object = (value: unknown): value is Record<string, any> => !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const id = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(value);
/** A provider's session: OpenCode's use underscores ("ses_…"). */
const sessionId = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const invalid = (): never => { throw new Error("Saved chat history is invalid. The original file has been preserved."); };

/** Title from the first message, including messages sent with attachments alone. */
export function automaticChatTitle(entries: AssistantEntry[]): string {
  const first = entries.find(entry => entry.kind === "user");
  const text = first?.text.replace(/\s+/g, " ").trim();
  // Attachment metadata in older archives was optional and not schema-validated.
  const names = Array.isArray(first?.attachments)
    ? first.attachments.flatMap(attachment => object(attachment) && typeof attachment.name === "string"
      && attachment.name.trim() ? [attachment.name.replace(/\s+/g, " ").trim()] : []).join(", ")
    : "";
  // Do not split an emoji's surrogate pair: the native JSON writer needs valid Unicode.
  // Seventy code points need at most 140 code units; avoid expanding an entire message.
  const title = (text || names || "New chat").slice(0, 140);
  return Array.from(title).slice(0, 70).join("");
}

/** Validate the entire archive before publishing it or enabling saves. Pending actions are never replayed. */
export function readChatArchive(value: unknown): ChatArchive | null {
  if (value === null) return null;
  if (!object(value) || value.version !== 1 || !Array.isArray(value.chats) || typeof value.activeId !== "string") return invalid();
  const archive: ChatArchive = JSON.parse(JSON.stringify(value));
  const seen = new Set<string>();
  for (const chat of archive.chats) {
    if (!object(chat) || !id(chat.id) || seen.has(chat.id) || typeof chat.title !== "string"
      || typeof chat.titleEdited !== "boolean" || !finite(chat.createdAt) || !finite(chat.updatedAt)
      || typeof chat.model !== "string" || !EFFORTS.includes(chat.effort) || typeof chat.draft !== "string"
      || typeof chat.inFlight !== "boolean"
      || !object(chat.usage) || ![chat.usage.input, chat.usage.output, chat.usage.cacheRead].every(finite)
      || (chat.lastTurnMs !== null && !finite(chat.lastTurnMs)) || (chat.sessionId !== null && !sessionId(chat.sessionId))
      || !Array.isArray(chat.entries)) return invalid();
    seen.add(chat.id);
    let interrupted = chat.inFlight;
    chat.inFlight = false;
    const entries = new Set<string>();
    for (const entry of chat.entries) {
      if (!object(entry) || !id(entry.id) || entries.has(entry.id)) return invalid();
      entries.add(entry.id);
      switch (entry.kind) {
        case "user": if (typeof entry.text !== "string") return invalid(); break;
        case "assistant":
          if (typeof entry.text !== "string" || typeof entry.thinking !== "string" || typeof entry.streaming !== "boolean") return invalid();
          interrupted ||= entry.streaming; entry.streaming = false; break;
        case "notice":
          if (typeof entry.text !== "string" || !["error", "info"].includes(entry.tone)) return invalid(); break;
        case "tool":
          if (typeof entry.toolUseId !== "string" || typeof entry.command !== "string" || !["read", "write"].includes(entry.effect)
            || typeof entry.result !== "string" || !["running", "awaiting", "done", "failed", "denied", "cancelled"].includes(entry.status)) return invalid();
          if (entry.status === "running" || entry.status === "awaiting") {
            interrupted = true; entry.status = "cancelled"; entry.result = "Interrupted when the app closed. This action will not be replayed.";
          }
          break;
        default: return invalid();
      }
    }
    // Older attachment-only sends wrote an empty title. Repair the cloned
    // metadata after validating the transcript; never discard the conversation.
    if (!chat.title.trim()) chat.title = automaticChatTitle(chat.entries);
    // Archives saved alongside local Ollama models carry fields that no longer apply.
    const legacy = chat as Partial<Record<"lastProvider" | "localHistory", unknown>>;
    delete legacy.lastProvider; delete legacy.localHistory;
    if (chat.model.startsWith("ollama:")) chat.model = "";
    // Chats saved before Codex and OpenCode joined the Assistant ran on Claude Code.
    if (!isAiProvider(chat.provider)) chat.provider = "claude";
    if (interrupted) chat.entries.push({ id: crypto.randomUUID(), kind: "notice", tone: "info", text: "The previous response was interrupted. Send a message to continue; pending actions were cancelled." });
  }
  if (archive.chats.length && !seen.has(archive.activeId)) return invalid();
  return archive;
}

export function chatPreview(entries: AssistantEntry[]): string {
  let entry: AssistantEntry | undefined;
  for (let i = entries.length - 1; i >= 0; i--) { const e = entries[i]; if (e.kind === "user" || (e.kind === "assistant" && e.text)) { entry = e; break; } }
  return entry && "text" in entry ? entry.text.replace(/\s+/g, " ").slice(0, 120) : "No messages yet";
}
