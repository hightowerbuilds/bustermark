import type { AppSettings } from "./ipc";
import { isNotesPath } from "./notes-storage";
import { resolveEditorSettings } from "./editor-settings";

/** Managed Notes always autosave. External documents follow the explicit global choice. */
export function autoSaveDelay(settings: AppSettings, path: string, notesRoot: string | null): number | null {
  if (!path) return null;
  if (isNotesPath(path, notesRoot)) return 500;
  if (/\.(md|markdown)$/i.test(path)) return settings.auto_save ? settings.auto_save_delay_ms : null;
  const legacy = resolveEditorSettings(settings, path);
  return legacy.auto_save ? legacy.auto_save_delay_ms : null;
}
