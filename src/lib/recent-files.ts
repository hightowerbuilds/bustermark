export interface RecentFile { path: string; name: string }
const KEY = "buster-recent-files";
const DAMAGED_KEY = `${KEY}-damaged`;

export function readRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    let value: unknown;
    try {
      value = JSON.parse(raw);
      if (!Array.isArray(value) || value.some(file => !file || typeof file.path !== "string" || !file.path.trim()
        || typeof file.name !== "string" || !file.name.trim())) throw new Error("Invalid recent-file records");
    } catch (error) {
      // Preserve the original for diagnosis before a future successful open updates recents.
      try { localStorage.setItem(DAMAGED_KEY, raw); } catch { /* Original remains in KEY. */ }
      console.warn("Recent files could not be loaded", error);
      return [];
    }
    return (value as RecentFile[]).slice(0, 20).map(({path, name}) => ({path, name}));
  } catch (error) {
    console.warn("Recent-file storage is unavailable", error);
    return [];
  }
}

export function writeRecentFiles(files: RecentFile[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(files.slice(0, 20))); }
  catch (error) { console.warn("Recent files were not persisted", error); }
}
