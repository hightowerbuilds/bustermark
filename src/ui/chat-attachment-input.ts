import { createSignal, createComputed, onCleanup, onMount } from "solid-js";
import {
  MAX_ATTACHMENTS, addAttachments, nativeAttachmentDeps, prepareAttachment, readAttachments, readPastedImage,
  type AttachmentDeps, type ChatAttachment,
} from "../lib/chat-attachments";

/** Tauri's file drop over the window (`onDragDropEvent`); positions are physical pixels. */
export type DropEvent =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "leave" };

async function listenForDrops(handler: (event: DropEvent) => void): Promise<() => void> {
  if (!("__TAURI_INTERNALS__" in window)) return () => {};
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  return getCurrentWebview().onDragDropEvent(event => handler(event.payload as DropEvent));
}

const PICKABLE = ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "txt", "md", "markdown", "csv", "tsv", "json", "yaml", "yml", "xml",
  "html", "css", "js", "ts", "tsx", "jsx", "py", "rs", "go", "java", "c", "h", "cpp", "swift", "rb", "sh", "toml", "ini", "log", "tex", "srt", "fountain"];

/**
 * Pending attachments for the Language Model composer: files dropped on the sidebar, images pasted
 * into the message box, and files picked with Attach. Nothing is sent until `take()` at send time.
 */
export function useChatAttachments(sidebar: () => HTMLElement | undefined, deps: AttachmentDeps = nativeAttachmentDeps, listen = listenForDrops, scope: () => string = () => "composer") {
  const [attachments, setAttachments] = createSignal<ChatAttachment[]>([]);
  const [error, setError] = createSignal("");
  const [pending, setPending] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);

  let generation = 0, disposed = false, previousScope = scope();
  createComputed(() => {
    const next = scope();
    if (next !== previousScope) {
      const hadFiles = attachments().length > 0;
      generation++; setPending(false); previousScope = next; setAttachments([]); setDragging(false);
      setError(hadFiles ? "Pending attachments were cleared when changing conversations or closing the assistant." : "");
    }
  });
  onCleanup(() => { disposed = true; generation++; });
  const current = (ticket: number) => !disposed && ticket === generation && previousScope === scope();

  function accept(incoming: ChatAttachment[], errors: string[]) {
    const added = addAttachments(attachments(), incoming);
    setAttachments(added.attachments);
    setError([...errors, ...added.errors].join(" "));
  }

  async function attachPaths(paths: string[], ticket = generation) {
    if (!paths.length || !current(ticket)) return;
    if (pending()) { setError("Wait for the current attachments to finish loading."); return; }
    setPending(true);
    try {
      const read = await readAttachments(paths, deps, {remaining: MAX_ATTACHMENTS - attachments().length, cancelled: () => !current(ticket)});
      if (current(ticket)) accept(read.attachments, read.errors);
    } finally { if (current(ticket)) setPending(false); }
  }

  function inside(position: { x: number; y: number }) {
    const rect = sidebar()?.getBoundingClientRect();
    if (!rect) return false;
    const scale = window.devicePixelRatio || 1;
    const x = position.x / scale, y = position.y / scale;
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function onDrop(event: DropEvent) {
    if (event.type === "leave") { setDragging(false); return; }
    const over = inside(event.position);
    if (event.type === "drop") {
      setDragging(false);
      if (over) void attachPaths(event.paths);
    } else setDragging(over);
  }

  onMount(() => {
    let stop: (() => void) | undefined, disposed = false;
    void listen(onDrop).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; }).catch(() => {});
    onCleanup(() => { disposed = true; stop?.(); });
  });

  /** A screenshot or copied image pasted into the message box becomes an attachment. */
  function paste(event: ClipboardEvent) {
    const images = [...(event.clipboardData?.items ?? [])].filter(item => item.kind === "file" && item.type.startsWith("image/"))
      .map(item => item.getAsFile()).filter((file): file is File => !!file);
    if (!images.length) return;
    if (!event.clipboardData?.types.includes("text/plain")) event.preventDefault();
    const ticket = generation;
    if (pending()) { setError("Wait for the current attachments to finish loading."); return; }
    const remaining = MAX_ATTACHMENTS - attachments().length;
    setPending(true);
    void (async () => {
      const incoming: ChatAttachment[] = [], errors: string[] = [];
      if (images.length > remaining) errors.push(`Only ${remaining} more attachments fit; excess images were not read.`);
      for (const file of images.slice(0, remaining)) {
        if (!current(ticket)) break;
        try {
          const read = await readPastedImage(file, file.name || "Pasted image.png");
          if (!current(ticket)) break;
          incoming.push(await prepareAttachment(read, deps));
        } catch (error) { errors.push(String(error)); }
      }
      if (current(ticket)) { accept(incoming, errors); setPending(false); }
    })();
  }

  async function pick() {
    const ticket = generation;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const chosen = await open({ multiple: true, title: "Attach to message", filters: [{ name: "Images and text files", extensions: PICKABLE }] });
    await attachPaths(Array.isArray(chosen) ? chosen : chosen ? [chosen] : [], ticket);
  }

  return {
    attachments, error, dragging, pending, attachPaths, onDrop, paste, pick,
    remove: (id: string) => { setAttachments(list => list.filter(a => a.id !== id)); setError(""); },
    /** The attachments for the message being sent; the composer starts empty again. */
    take: () => { generation++; const list = attachments(); setAttachments([]); setError(""); return list; },
  };
}
