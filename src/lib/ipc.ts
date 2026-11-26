import { DiskCache } from "./disk-cache";
import { invoke } from "@tauri-apps/api/core";

export interface NotesWorkspace { root: string; first_run: boolean; desktop_link: string | null; warning: string | null; }
export const initializeNotesWorkspace = () => invoke<NotesWorkspace>("initialize_notes_workspace");

export interface FileContent {
  path: string;
  content: string;
  file_name: string;
}

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export const resolveFilePath = (path: string) => invoke<string>("resolve_file_path", { path });

// File commands

// What the app itself last read, wrote, or created at each path. macOS can report the
// app's own create or save after the watcher's self-save window, so the watcher treats
// a change whose content matches this as no change.
const knownDisk = new DiskCache();
export const knownDiskContent = (path: string) => knownDisk.get(path);
function expectOnDisk<T>(path: string, content: string, write: Promise<T>): Promise<T> {
  knownDisk.set(path, content);
  return write.catch(error => { knownDisk.delete(path); throw error; });
}

export const readFile = (path: string) =>
  invoke<FileContent>("read_file", { path }).then(file => { knownDisk.set(file.path, file.content); return file; });

export const writeFile = (path: string, content: string, mustExist = false) =>
  expectOnDisk(path, content, invoke<void>("write_file", { path, content, mustExist }));

export const writeSelectedFile = (path: string, content: string, mustExist = false) =>
  expectOnDisk(path, content, invoke<void>("write_selected_file", { path, content, mustExist }));

export const listDirectory = (path: string) =>
  invoke<DirEntry[]>("list_directory", { path });

export const watchFile = (path: string) =>
  invoke<void>("watch_file", { path });

export const unwatchFile = (path: string) => {
  knownDisk.delete(path);
  return invoke<void>("unwatch_file", { path });
};

function entryChanged(oldPath: string, newPath: string | null) {
  knownDisk.move(oldPath, newPath);
  window.dispatchEvent(new CustomEvent("buster-entry-changed", { detail: { oldPath, newPath } }));
}
export const moveEntry = async (source: string, destDir: string) => {
  const identity = await resolveFilePath(source);
  const path = await invoke<string>("move_entry", { source, destDir });
  entryChanged(identity, await resolveFilePath(path));
  return path;
};

export const createFile = (path: string) =>
  expectOnDisk(path, "", invoke<void>("create_file", { path }));

export const createDirectory = (path: string) =>
  invoke<void>("create_directory", { path });

export const renameEntry = async (oldPath: string, newName: string) => {
  const identity = await resolveFilePath(oldPath);
  const path = await invoke<string>("rename_entry", { oldPath, newName });
  entryChanged(identity, await resolveFilePath(path));
  return path;
};

export const deleteEntry = async (path: string) => {
  const identity = await resolveFilePath(path);
  const trashed = await invoke<string>("delete_entry", { path });
  entryChanged(identity, null);
  return trashed;
};

export interface BinaryFileContent {
  path: string;
  data_url: string;
  file_name: string;
  size: number;
}

export const readBinaryFile = (path: string) =>
  invoke<BinaryFileContent>("read_binary_file", { path });

export const setWorkspaceRootIpc = (path: string | null) =>
  invoke<void>("set_workspace_root", { path });


// Settings
export interface EditorLanguageSettings {
  tab_size?: number | null;
  use_spaces?: boolean | null;
  word_wrap?: boolean | null;
  auto_save?: boolean | null;
  auto_save_delay_ms?: number | null;
}

export interface AppSettings {
  word_wrap: boolean;
  font_size: number;
  font_family: string;
  tab_size: number;
  use_spaces: boolean;
  line_numbers: boolean;
  cursor_blink: boolean;
  ui_zoom: number;
  recent_folders: string[];
  theme_mode: string;
  theme_hue: number;
  theme_scheme_id: string;
  effect_cursor_glow: number;
  effect_vignette: number;
  effect_grain: number;
  keybindings?: Record<string, string>;
  syntax_colors?: Record<string, string>;
  auto_save: boolean;
  auto_save_delay_ms: number;
  language_settings?: Record<string, EditorLanguageSettings>;
  blog_theme: string;
  /** How text moves when the Spread menu opens: "off", "calm", or "wild". */
  spread_motion: string;
  show_indent_guides: boolean;
  show_whitespace: boolean;
  /** The AI command-line tool for writing actions. */
  ai_provider: "claude" | "codex" | "opencode";
}

export const loadSettings = () =>
  invoke<AppSettings>("load_settings");

export const saveSettings = (settings: AppSettings) =>
  invoke<void>("save_settings", { settings });

export const addRecentFolder = (folder: string) =>
  invoke<AppSettings>("add_recent_folder", { folder });

// Search
export interface SearchMatch {
  line: number;
  start_col: number;
  end_col: number;
}

// Workspace files
export interface WorkspaceFile {
  path: string;
  relative_path: string;
  name: string;
}

export const listWorkspaceFiles = (root: string) =>
  invoke<WorkspaceFile[]>("list_workspace_files", { root });

// Workspace content search
export interface WorkspaceSearchResult {
  path: string;
  relative_path: string;
  line_number: number;
  line_content: string;
  col: number;
}

export interface WorkspaceSearchResponse { results: WorkspaceSearchResult[]; skipped_files: number; scanned_files: number; truncated: boolean }
export const workspaceSearch = (workspaceRoot: string, query: string, limit = 200, excludePaths: string[] = []) =>
  invoke<WorkspaceSearchResponse>("workspace_search", { workspaceRoot, query, limit, excludePaths });

// Multi-cursor editing
export interface CursorPos {
  line: number;
  col: number;
}

// ── Session ─────────────────────────────────────────────────────────

export interface SessionTab {
  id: string;
  type: string;
  name: string;
  path: string;
  dirty: boolean;
  cursor_line: number;
  cursor_col: number;
  scroll_top: number;
  backup_key: string | null;
  selection?: import("../editor/engine").Selection | null;
}

export interface SessionState {
  version: number;
  workspace_root: string | null;
  active_tab_id: string | null;
  split_view?: import("./split-view").SplitView | null;
  /** Read-only compatibility fields for version 1 sessions. */
  layout_mode?: unknown;
  pane_workspace?: unknown;
  sidebar_visible: boolean;
  sidebar_width: number;
  tabs: SessionTab[];
  timestamp: string;
}

export const saveSession = (session: SessionState) =>
  invoke<void>("save_session", { session });

export const printPrinters = () => invoke<import("./printing").Printer[]>("print_printers");
export const printDocument = (request: import("./printing").PrintRequest) =>
  invoke<import("./printing").PrintResult>("print_document", { request });

export const loadSession = () =>
  invoke<SessionState | null>("load_session");

export const saveBackupBuffer = (filePath: string, content: string) =>
  invoke<string>("save_backup_buffer", { filePath, content });

export const loadBackupBuffer = (backupKey: string) =>
  invoke<string | null>("load_backup_buffer", { backupKey });

export const deleteBackupBuffer = (backupKey: string) =>
  invoke<void>("delete_backup_buffer", { backupKey });

export const confirmAppClose = () =>
  invoke<void>("confirm_app_close");

export const setRunningFlag = () =>
  invoke<boolean>("set_running_flag");
