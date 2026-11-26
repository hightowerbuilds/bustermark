import { extname } from "buster-path";

export type TabType =
  | "file"
  | "image"
  | "settings"
  | "keybindings"
  | "ai"
  | "search-portal"
  | "writing-review";

const IMAGE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif", "tiff", "tif",
]);

export function isImageFile(path: string): boolean {
  const ext = extname(path);
  if (!ext) return false;
  return IMAGE_EXTENSIONS.has(ext.slice(1).toLowerCase());
}

export interface Tab {
  id: string;
  name: string;
  /** Canonical identity used for saves, deduplication and watcher events. */
  path: string;
  /** Original location selected by the writer (may be a shortcut). */
  displayPath?: string;
  dirty: boolean;
  saveState?: "saving" | "saved" | "failed";
  saveError?: string;
  type: TabType;
  /** Cursor used until a restored document's editor mounts. */
  restoredSelection?: { anchor: { line: number; col: number }; head: { line: number; col: number } } | null;
  restoredCursor?: { line: number; col: number };
}
