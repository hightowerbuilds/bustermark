import { treeFocus } from "../lib/a11y";
import { showError } from "../lib/notify";
import { Component, createSignal, createEffect, on, onCleanup, For, Show } from "solid-js";
import { listDirectory, createFile, createDirectory, moveEntry } from "../lib/ipc";
import { TreeItem, SidebarContextMenu, type TreeNode, isDragging, getDragNode, refreshDir, setRefreshDir } from "./SidebarTree";
import { basename } from "buster-path";
import CanvasSidebarHeader from "./CanvasSidebarHeader";

interface SidebarProps {
  onFileSelect: (path: string) => void;
  onFolderOpen?: (path: string) => void;
  onChangeDirectory?: () => void;
  onCloseDirectory?: () => void;
  workspaceRoot?: string | null;
}

const Sidebar: Component<SidebarProps> = (props) => {
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let generation = 0, disposed = false;
  onCleanup(() => { disposed = true; generation++; });
  const [rootEntries, setRootEntries] = createSignal<TreeNode[]>([]);
  const [rootPath, setRootPath] = createSignal<string | null>(null);
  const [creatingRoot, setCreatingRoot] = createSignal<{ type: "file" | "folder" } | null>(null);
  const [rootDropTarget, setRootDropTarget] = createSignal(false);

  createEffect(
    on(
      () => props.workspaceRoot,
      (newRoot) => {
        if (newRoot && newRoot !== rootPath()) {
          generation++; setError(""); setRootEntries([]);
          setRootPath(newRoot);
          refreshRoot(newRoot);
        } else if (!newRoot) {
          generation++; setError("");
          setRootPath(null);
          setRootEntries([]);
        }
      }
    )
  );

  async function openFolder() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({ directory: true });
    if (selected) {
      setRootPath(selected as string);
      props.onFolderOpen?.(selected as string);
      await refreshRoot(selected as string);
    }
  }

  async function refreshRoot(path?: string) {
    const p = path || rootPath();
    if (!p) return;
    const ticket = ++generation;
    try {
      const entries = await listDirectory(p);
      if (disposed || ticket !== generation || p !== rootPath()) return;
      setError("");
      const prev = rootEntries();
      const prevMap = new Map(prev.map((o) => [o.path, o]));
      setRootEntries(entries.map((e) =>
        prevMap.get(e.path) || { ...e, children: [], expanded: false, parentPath: p }
      ));
    } catch (err) {
      if (!disposed && ticket === generation && p === rootPath()) setError(`Could not open folder: ${String(err)}`);
    }
  }

  async function handleRootCreate(name: string, type: "file" | "folder") {
    const trimmed = name.trim();
    if (busy()) return;
    if (!trimmed || !rootPath()) return;
    if (trimmed === "." || trimmed === ".." || /[/\\\0]/.test(trimmed)) { showError("Enter a name without path separators"); return; }
    const fileName = type === "file" && !trimmed.includes(".") ? `${trimmed}.md` : trimmed;
    const fullPath = rootPath()! + "/" + fileName;
    setBusy(true); setError("");
    try {
      if (type === "file") {
        await createFile(fullPath);
        props.onFileSelect(fullPath);
      } else {
        await createDirectory(fullPath);
      }
      setCreatingRoot(null);
      await refreshRoot();
    } catch (err) {
      setError(`Could not create the ${type}: ${String(err)}`);
    } finally { setBusy(false); }
  }

  // ── Root drop zone handlers ──
  function handleRootPointerEnter() {
    const node = getDragNode();
    if (isDragging() && node && node.parentPath !== rootPath()) {
      setRootDropTarget(true);
    }
  }

  function handleRootPointerLeave() {
    setRootDropTarget(false);
  }

  async function handleRootDrop() {
    const node = getDragNode();
    if (!isDragging() || !node || !rootDropTarget()) { setRootDropTarget(false); return; }
    const root = rootPath();
    if (!root) { setRootDropTarget(false); return; }
    const sourceParent = node.parentPath || null;
    try {
      await moveEntry(node.path, root);
      await refreshRoot();
      if (sourceParent && sourceParent !== root) setRefreshDir(sourceParent);
    } catch (err) {
      setError(`Could not move item: ${String(err)}`);
    }
    setRootDropTarget(false);
  }

  // Targeted refresh: when refreshDir matches root, re-list root entries
  createEffect(on(refreshDir, (dir) => {
    if (dir && (dir === "*" || dir === rootPath())) refreshRoot();
  }, { defer: true }));

  // Pick up Finder changes to the Desktop shortcut when returning to the app.
  const refreshOnFocus = () => setRefreshDir("*");
  window.addEventListener("focus", refreshOnFocus);
  onCleanup(() => window.removeEventListener("focus", refreshOnFocus));

  return (
    <div class="sidebar">
      <CanvasSidebarHeader
        title={rootPath() ? (basename(rootPath()!) || rootPath()!) : "Explorer"}
        hasWorkspace={!!rootPath()}
        onOpen={() => props.onChangeDirectory ? props.onChangeDirectory() : openFolder()}
        onNewFolder={() => rootPath() ? setCreatingRoot({ type: "folder" }) : openFolder()}
        onNewFile={() => rootPath() ? setCreatingRoot({ type: "file" }) : openFolder()}
        onCloseDirectory={rootPath() ? props.onCloseDirectory : undefined}
      />

      <Show when={error()}><div role="alert" class="sidebar-error">{error()} <button onClick={() => void refreshRoot()}>Refresh folder</button></div></Show>
      <Show
        when={rootPath()}
        fallback={
          <div class="sidebar-empty">
            <span>Select a folder to browse and create files.</span>
          </div>
        }
      >
        <div ref={treeFocus} class="tree" role="tree" aria-label="File explorer" tabindex="0" onFocus={e=>{if(e.target===e.currentTarget)e.currentTarget.querySelector<HTMLElement>('[role="treeitem"]')?.focus();}}>
          <Show when={creatingRoot()}>
            <div
              class="tree-item tree-file"
              style={{ "padding-left": "8px" }}
            >
              <span class="file-icon">{creatingRoot()!.type === "folder" ? ">" : "#"}</span>
              <input
                class="tree-rename-input"
                disabled={busy()}
                placeholder={creatingRoot()!.type === "folder" ? "folder name" : "file name"}
                onKeyDown={(e) => {
                  const creating = creatingRoot();
                  if (e.key === "Enter" && creating) handleRootCreate(e.currentTarget.value, creating.type);
                  if (e.key === "Escape") setCreatingRoot(null);
                  e.stopPropagation();
                }}
                onBlur={(e) => {
                  const creating = creatingRoot();
                  if (creating) handleRootCreate(e.currentTarget.value, creating.type);
                }}
                onClick={(e) => e.stopPropagation()}
                ref={(el) => setTimeout(() => el.focus(), 0)}
              />
            </div>
          </Show>
          <For each={rootEntries()}>
            {(entry) => (
              <TreeItem
                node={entry}
                depth={0}
                onFileSelect={props.onFileSelect}
                onMoved={() => refreshRoot()}
                workspaceRoot={rootPath() || undefined}
              />
            )}
          </For>
          <Show when={isDragging()}>
            <div
              class={`tree-root-zone ${rootDropTarget() ? "tree-drop-target" : ""}`}
              onPointerEnter={handleRootPointerEnter}
              onPointerLeave={handleRootPointerLeave}
              onPointerUp={handleRootDrop}
            >
              / {(rootPath() ? basename(rootPath()!) : "") || "root"}
            </div>
          </Show>
        </div>
      </Show>

      <SidebarContextMenu />
    </div>
  );
};

export default Sidebar;
