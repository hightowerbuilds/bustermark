import { Component, createSignal, createEffect, on, onCleanup, For, Show } from "solid-js";
import { listWorkspaceFiles, workspaceSearch } from "../lib/ipc";
import type { WorkspaceFile, WorkspaceSearchResult } from "../lib/ipc";
import { registry, type Command } from "../lib/command-registry";
import { createFocusTrap } from "../lib/a11y";
import { basename, dirname } from "buster-path";

interface CommandPaletteProps {
  visible: boolean;
  workspaceRoot: string | null;
  onClose: () => void;
  onFileSelect: (path: string) => Promise<boolean | void> | void;
  notesRoot?: string | null;
  liveNotes?: () => Array<{tabId: string; path: string; name: string; text: string; active: boolean}>;
  onTabSelect?: (id: string) => void;
  onGoToLine?: (line: number, col: number) => void;
  initialQuery?: string;
  recentFiles?: { path: string; name: string }[];
}

function fuzzyMatch(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0;
  let score = 0;
  let lastMatchIdx = -1;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 1;
      if (lastMatchIdx === ti - 1) score += 2;
      if (ti === 0 || t[ti - 1] === "/" || t[ti - 1] === "." || t[ti - 1] === "-" || t[ti - 1] === "_") {
        score += 3;
      }
      lastMatchIdx = ti;
      qi++;
    }
  }

  return qi === q.length ? score : -1;
}

function formatKeybinding(kb?: string): string {
  if (!kb) return "";
  return kb
    .replace(/Mod\+/g, navigator.platform.startsWith("Mac") ? "\u2318" : "Ctrl+")
    .replace(/Shift\+/g, "\u21E7")
    .replace(/Alt\+/g, "\u2325")
    .replace(/=$/, "+");
}

const CommandPalette: Component<CommandPaletteProps> = (props) => {
  let inputRef: HTMLInputElement | undefined;

  const [query, setQuery] = createSignal("");
  const [files, setFiles] = createSignal<WorkspaceFile[]>([]);
  const [filtered, setFiltered] = createSignal<WorkspaceFile[]>([]);
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [isCommand, setIsCommand] = createSignal(false);
  const [isSearchMode, setIsSearchMode] = createSignal(false);
  const [searchResults, setSearchResults] = createSignal<Array<WorkspaceSearchResult & {tabId?: string}>>([]);
  const [isLineMode, setIsLineMode] = createSignal(false);
  const [filteredCommands, setFilteredCommands] = createSignal<Command[]>([]);
  const [searching, setSearching] = createSignal(false);
  let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let paletteRef: HTMLDivElement | undefined;

  const trap = createFocusTrap(() => paletteRef, () => props.onClose());

  const [scope, setScope] = createSignal("workspace");
  const [limit, setLimit] = createSignal(200);
  const [error, setError] = createSignal("");
  const [summary, setSummary] = createSignal("");
  const [truncated, setTruncated] = createSignal(false);
  const [opening, setOpening] = createSignal(false);
  let instance = 0, request = 0;
  onCleanup(() => { instance++; request++; if (searchDebounceTimer) clearTimeout(searchDebounceTimer); });
  createEffect(on(() => [props.visible, props.workspaceRoot] as const, ([visible, root]) => {
    const ticket = ++instance;
    request++;
    setFiles([]); setError("");
    if (!visible) { trap.deactivate(); return; }
    setQuery(props.initialQuery ?? ""); setLimit(200); setSelectedIdx(0);
    trap.activate(); requestAnimationFrame(() => { if (ticket === instance && props.visible) inputRef?.focus(); });
    if (root) void listWorkspaceFiles(root).then(result => {
      if (ticket === instance && props.visible) setFiles(result);
    }, err => { if (ticket === instance && props.visible) setError(`Could not list files: ${String(err)}`); });
  }));

  createEffect(() => {
    const q = query(), root = scope() === "notes" ? props.notesRoot : props.workspaceRoot;
    const mode = scope(), count = limit(), fileList = files(), visible = props.visible;
    const ticket = ++request, openInstance = instance;
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    setSearching(false); setSearchResults([]); setSummary(""); setTruncated(false); setSelectedIdx(0);
    setIsLineMode(q.startsWith(":")); setIsSearchMode(q.startsWith("#")); setIsCommand(q.startsWith(">"));
    if (!visible) return;
    if (q.startsWith(":")) return;
    if (q.startsWith("#")) {
      const phrase = q.slice(1).trim();
      if (!phrase) return;
      setSearching(true);
      const current = () => ticket === request && openInstance === instance && props.visible;
      searchDebounceTimer = setTimeout(async () => {
        try {
          const live = (props.liveNotes?.() ?? []).filter(note => mode === "current" ? note.active : mode === "open" ? true : !!root && note.path.startsWith(root.replace(/\/+$/, "") + "/"));
          const hits: Array<WorkspaceSearchResult & {tabId?: string}> = [];
          const pattern = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
          let clipped = false, remaining = 2_000_000;
          for (const note of live) {
            const text = note.text.slice(0, Math.max(0, remaining)); remaining -= text.length;
            clipped ||= text.length < note.text.length;
            for (const [line, content] of text.split("\n").entries()) {
              const found = pattern.exec(content); if (!found) continue;
              if (hits.length >= count) { clipped = true; break; }
              hits.push({tabId: note.tabId, path: note.path, relative_path: note.name, line_number: line, col: found.index, line_content: content});
            }
          }
          let skipped = 0, scanned = 0;
          if (mode === "notes" || mode === "workspace") {
            if (!root) throw new Error(`Choose a ${mode === "notes" ? "Notes" : "workspace"} folder first.`);
            const response = await workspaceSearch(root, phrase, count, live.map(note => note.path));
            hits.push(...response.results); skipped = response.skipped_files; scanned = response.scanned_files; clipped ||= response.truncated;
          }
          if (!current()) return;
          setError(""); setSearchResults(hits.slice(0, count)); setTruncated(clipped || hits.length > count);
          setSummary(`${Math.min(hits.length, count)} matches · ${live.length} live notes (including unsaved text) · ${scanned} saved files · ${skipped} skipped (large, binary or unreadable). Hidden and ignored files are excluded.`);
        } catch (err) { if (current()) setError(String(err)); }
        finally { if (current()) setSearching(false); }
      }, 250);
      return;
    }
    if (q.startsWith(">")) { setFilteredCommands(registry.search(q.slice(1).trim())); return; }
    setFiltered(q ? fileList.map(file => ({file, score:fuzzyMatch(q,file.relative_path)})).filter(item => item.score > 0).sort((a,b) => b.score-a.score).slice(0,50).map(item => item.file) : fileList.slice(0,50));
  });

  async function openResult(result: WorkspaceSearchResult & {tabId?: string}) {
    if (opening()) return;
    const ticket = instance;
    setOpening(true); setError("");
    try {
      if (result.tabId) props.onTabSelect?.(result.tabId);
      else if (await props.onFileSelect(result.path) === false) throw new Error("The file could not be opened. The current note was kept.");
      if (ticket !== instance || !props.visible) return;
      props.onGoToLine?.(result.line_number, result.col); props.onClose();
    } catch (err) { if (ticket === instance) setError(String(err)); }
    finally { setOpening(false); }
  }

  function resultCount(): number {
    if (isSearchMode()) return searchResults().length;
    if (isCommand()) return filteredCommands().length;
    return filtered().length;
  }

  async function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      const max = resultCount();
      setSelectedIdx(Math.min(selectedIdx() + 1, max - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx(Math.max(selectedIdx() - 1, 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setSelectedIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      const max = resultCount();
      setSelectedIdx(Math.max(max - 1, 0));
    } else if (e.key === "PageDown") {
      e.preventDefault();
      const max = resultCount();
      setSelectedIdx(Math.min(selectedIdx() + 10, max - 1));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      setSelectedIdx(Math.max(selectedIdx() - 10, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (isSearchMode()) {
        const result = searchResults()[selectedIdx()];
        if (result) {
          await openResult(result);
        }
      } else if (isLineMode()) {
        const target = query().slice(1).trim();

        const match = target.match(/^(\d+)(?::(\d+))?$/);
        if (match && props.onGoToLine) {
          const line = Math.max(0, Number.parseInt(match[1], 10) - 1);
          const col = Math.max(0, Number.parseInt(match[2] ?? "1", 10) - 1);
          props.onGoToLine(line, col);
          props.onClose();
        }
      } else if (isCommand()) {
        const cmd = filteredCommands()[selectedIdx()];
        if (cmd) { cmd.execute(); props.onClose(); }
      } else {
        const file = filtered()[selectedIdx()];
        if (file) {
          await props.onFileSelect(file.path);
          props.onClose();
        }
      }
    }
  }

  // Cleanup when palette closes
  createEffect(on(() => props.visible, (visible) => {
    if (!visible) {
      trap.deactivate();
      setIsSearchMode(false);
      setIsLineMode(false);
      setSearchResults([]);
      setSearching(false);
      setFilteredCommands([]);
      if (searchDebounceTimer) { clearTimeout(searchDebounceTimer); searchDebounceTimer = null; }
    }
  }));

  function handleBackdropClick(e: MouseEvent) {
    if ((e.target as HTMLElement).classList.contains("palette-backdrop")) {
      props.onClose();
    }
  }

  return (
    <div
      class="palette-backdrop"
      style={{ display: props.visible ? "flex" : "none" }}
      onClick={handleBackdropClick}
    >
      <div ref={paletteRef} class="palette" role="dialog" aria-modal="true" aria-label="Search and commands" aria-busy={opening()} onKeyDown={handleKeyDown}>
        <Show when={isSearchMode()}><label class="palette-scope">Search scope <select value={scope()} onChange={e => {setScope(e.currentTarget.value);setLimit(200);}}><option value="current">Current note</option><option value="open">Open notes</option><option value="notes">Notes folder</option><option value="workspace">Workspace</option></select></label></Show>
        <Show when={error()}><p role="alert" class="palette-empty">{error()}</p></Show>
        <Show when={summary()}><p role="status" class="palette-empty">{summary()}</p></Show>
        <Show when={truncated()}><p class="palette-empty">Results limited. Narrow your phrase.<Show when={limit() < 1000}><button onClick={() => setLimit(1000)}>Show up to 1,000</button></Show></p></Show>
        <input
          ref={inputRef}
          class="palette-input"
          aria-label="Search files, content, commands or line number"
          type="text"
          placeholder={isSearchMode() ? "Search file contents..." : isLineMode() ? "Go to line[:column]..." : props.workspaceRoot ? "Search files by name... (: line, # content, > commands)" : "Open a folder first (: line, > commands)"}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <div class="palette-results">
          <Show when={isSearchMode()}>
            <For each={searchResults()}>
              {(result, idx) => {
                const fileName = basename(result.path) || result.path;
                const truncated = result.line_content.length > 60
                  ? result.line_content.substring(0, 60) + "..."
                  : result.line_content;
                return (
                  <div
                    class={`palette-item ${idx() === selectedIdx() ? "palette-item-active" : ""}`}
                    onClick={() => void openResult(result)}
                  >
                    <span class="palette-item-icon">~</span>
                    <div style={{ "min-width": "0", flex: "1" }}>
                      <div class="palette-item-name">{fileName || result.relative_path}:{result.line_number + 1} — {truncated}</div>
                      <div class="palette-item-path">{result.relative_path}</div>
                    </div>
                  </div>
                );
              }}
            </For>
            <Show when={searching()}>
              <div class="palette-empty"><span class="spinner spinner-sm" style={{ "margin-right": "8px" }} /> Searching...</div>
            </Show>
            <Show when={!searching() && searchResults().length === 0 && query().slice(1).trim()}>
              <div class="palette-empty">No matches found</div>
            </Show>
          </Show>
          <Show when={isLineMode()}>
            <div class="palette-empty">line[:col]</div>
          </Show>
          <Show when={isCommand() && !isSearchMode() && !isLineMode()}>
            <For each={filteredCommands()}>
              {(cmd, idx) => (
                <div
                  class={`palette-item ${idx() === selectedIdx() ? "palette-item-active" : ""}`}
                  onClick={() => { cmd.execute(); props.onClose(); }}
                >
                  <span class="palette-item-icon">{">"}</span>
                  <span class="palette-item-name">{cmd.label}</span>
                  <Show when={cmd.keybinding}>
                    <span class="palette-item-keybinding">{formatKeybinding(cmd.keybinding)}</span>
                  </Show>
                </div>
              )}
            </For>
          </Show>
          <Show when={!isCommand() && !isSearchMode() && !isLineMode()}>
            {/* Recent files — shown when query is empty */}
            <Show when={!query() && props.recentFiles && props.recentFiles.length > 0}>
              <div class="palette-section-label">Recent</div>
              <For each={props.recentFiles!}>
                {(file, idx) => (
                  <div
                    class={`palette-item ${idx() === selectedIdx() ? "palette-item-active" : ""}`}
                    onClick={() => {
                      props.onFileSelect(file.path);
                      props.onClose();
                    }}
                  >
                    <span class="palette-item-icon">~</span>
                    <span class="palette-item-name">{file.name}</span>
                    <span class="palette-item-path">{basename(dirname(file.path)) || ""}</span>
                  </div>
                )}
              </For>
            </Show>
            <For each={filtered()}>
              {(file, idx) => {
                const adjustedIdx = () => (!query() && props.recentFiles ? idx() + props.recentFiles.length : idx());
                return (
                  <div
                    class={`palette-item ${adjustedIdx() === selectedIdx() ? "palette-item-active" : ""}`}
                    onClick={() => {
                      props.onFileSelect(file.path);
                      props.onClose();
                    }}
                  >
                    <span class="palette-item-icon">#</span>
                    <span class="palette-item-name">{file.name}</span>
                    <span class="palette-item-path">{file.relative_path}</span>
                  </div>
                );
              }}
            </For>
          </Show>
          <Show when={isCommand() && filteredCommands().length === 0}>
            <div class="palette-empty">No commands found</div>
          </Show>
          <Show when={!isCommand() && !isSearchMode() && !isLineMode() && filtered().length === 0 && query()}>
            <div class="palette-empty">No files found</div>
          </Show>
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
