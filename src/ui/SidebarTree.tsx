import { createPointerDrag, clampMenu } from "../lib/pointer-drag";
import { uiScale } from "../lib/ui-scale";
import { showError } from "../lib/notify";
import { Component, createSignal, createEffect, onCleanup, on, For, Show } from "solid-js";
import type { DirEntry } from "../lib/ipc";
import { listDirectory, moveEntry, createFile, createDirectory, renameEntry, deleteEntry } from "../lib/ipc";
import { createFocusTrap } from "../lib/a11y";
import { join, relativeTo, isDescendant } from "buster-path";

export interface TreeNode extends DirEntry {
  children?: TreeNode[];
  expanded?: boolean;
  parentPath?: string;
}

const DRAG_THRESHOLD = 5;

// ── Drag state (module-level) ──
let dragNode: TreeNode | null = null;
let dragActive = false;
let suppressNextClick = false;

// Reactive signal mirrors dragActive for UI bindings (e.g. root drop zone)
export const [isDragging, setIsDragging] = createSignal(false);

// Fire-and-forget signal: set a directory path to make it refresh its children
export const [refreshDir, setRefreshDir] = createSignal<string | null>(null, { equals: false });

export function getDragNode(): TreeNode | null { return dragNode; }

// Context menu state (shared across tree items)
const [ctxMenu, setCtxMenu] = createSignal<{ x: number; y: number; path: string; relativePath: string; name: string; isDir: boolean; parentPath?: string; onRename?: () => void; onDeleted?: () => void } | null>(null);

// Delete confirmation modal state
const [deleteConfirm, setDeleteConfirm] = createSignal<{ path: string; name: string; isDir: boolean; onDeleted?: () => void } | null>(null);

function dismissCtxMenu() { setCtxMenu(null); }

// ── TreeItem component ──────────────────────────────────────────

export const TreeItem: Component<{
  node: TreeNode;
  depth: number;
  onFileSelect: (path: string) => void;
  onMoved: () => void;
  workspaceRoot?: string;
  creatingChild?: { type: "file" | "folder" } | null;
  onCreatingChildDone?: () => void;
}> = (props) => {
  let row!: HTMLDivElement;
  const endRename=()=>{setRenaming(false);queueMicrotask(()=>row?.isConnected&&row.focus());};
  const [operationError, setOperationError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let readGeneration = 0, disposed = false;
  onCleanup(() => { disposed = true; readGeneration++; });
  const [children, setChildren] = createSignal<TreeNode[]>([]);
  const [expanded, setExpanded] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);
  const [dropTarget, setDropTarget] = createSignal(false);
  createEffect(() => { if (!isDragging()) setDropTarget(false); });
  const [renaming, setRenaming] = createSignal(false);
  const [renameValue, setRenameValue] = createSignal("");

  function renderNodeLabel() {
    return <span class="tree-name" title={props.node.name}>{props.node.name}</span>;
  }

  async function toggle() {
    if (!props.node.is_dir) {
      props.onFileSelect(props.node.path);
      return;
    }
    if (!loaded()) {
      await loadChildren();
    }
    setExpanded(!expanded());
  }

  async function loadChildren() {
    const ticket = ++readGeneration;
    const path = props.node.path;
    try {
      const entries = await listDirectory(props.node.path);
      if (disposed || ticket !== readGeneration || props.node.path !== path) return;
      setOperationError("");
      const prev = children();
      const prevMap = new Map(prev.map((o) => [o.path, o]));
      setChildren(entries.map((e) =>
        prevMap.get(e.path) || { ...e, children: [], expanded: false, parentPath: props.node.path }
      ));
      setLoaded(true);
    } catch (err) {
      if (!disposed && ticket === readGeneration) setOperationError(`Could not read folder: ${String(err)}`);
    }
  }

  function refreshChildren() {
    setLoaded(false);
    if (expanded()) {
      loadChildren();
    }
  }

  // React to targeted refresh signals from drag-and-drop / rename / delete
  createEffect(on(refreshDir, (dir) => {
    if (dir && (dir === props.node.path || (dir === "*" && expanded())) && loaded()) {
      loadChildren();
    }
  }, { defer: true }));

  function startRename() {
    setRenameValue(props.node.name);
    setRenaming(true);
  }

  async function commitRename() {
    if (!renaming() || busy()) return;
    const newName = renameValue().trim();
    if (!newName || newName === props.node.name) { endRename(); return; }
    setBusy(true); setOperationError("");
    try {
      await renameEntry(props.node.path, newName);
      setRenaming(false);
      if (props.node.parentPath) setRefreshDir(props.node.parentPath);
    } catch (err) {
      setOperationError(`Rename failed: ${String(err)}`);
    } finally { setBusy(false); }
  }

  async function commitCreate(name: string, type: "file" | "folder") {
    const trimmed = name.trim();
    if (busy()) return;
    if (!trimmed) return;
    if (trimmed === "." || trimmed === ".." || /[/\\\0]/.test(trimmed)) { showError("Enter a name without path separators"); return; }
    const fileName = type === "file" && !trimmed.includes(".") ? `${trimmed}.md` : trimmed;
    const fullPath = join(props.node.path, fileName);
    setBusy(true); setOperationError("");
    try {
      if (type === "file") {
        await createFile(fullPath);
        props.onFileSelect(fullPath);
      } else {
        await createDirectory(fullPath);
      }
      props.onCreatingChildDone?.();
      await loadChildren();
      setExpanded(true);
    } catch (err) {
      setOperationError(`Could not create the ${type}: ${String(err)}`);
    } finally { setBusy(false); }
  }

  function handleClick() {
    if (suppressNextClick) { suppressNextClick = false; return; }
    if (renaming()) return;
    toggle();
  }

  const beginDrag = createPointerDrag();
  function handlePointerDown(e: PointerEvent) {
    if (renaming()) return;
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;

    const onMove = (ev: PointerEvent) => {
      if (!dragActive && (Math.abs(ev.clientX - startX) > DRAG_THRESHOLD || Math.abs(ev.clientY - startY) > DRAG_THRESHOLD)) {
        dragActive = true;
        dragNode = props.node;
        suppressNextClick = true;
        setIsDragging(true);
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";

        let ghost = document.getElementById("sidebar-drag-ghost");
        if (!ghost) {
          ghost = document.createElement("div");
          ghost.id = "sidebar-drag-ghost";
          ghost.className = "sidebar-drag-ghost";
          document.body.appendChild(ghost);
        }
        ghost.textContent = props.node.name;
        ghost.style.display = "block";
      }
      if (dragActive) {
        const ghost = document.getElementById("sidebar-drag-ghost");
        if (ghost) {
          ghost.style.left = `${ev.clientX + 12}px`;
          ghost.style.top = `${ev.clientY - 8}px`;
        }
      }
    };

    const onUp = () => {

      const ghost = document.getElementById("sidebar-drag-ghost");
      ghost?.remove();
      setDropTarget(false);

      const wasDragging = dragActive;
      dragActive = false;
      dragNode = null;
      setIsDragging(false);

      if (wasDragging) {
        requestAnimationFrame(() => { suppressNextClick = false; });
      }
    };

    beginDrag(e, onMove, onUp, "default");
  }

  function handlePointerEnter() {
    if (dragActive && props.node.is_dir && dragNode
        && dragNode.path !== props.node.path
        && dragNode.parentPath !== props.node.path
        && !isDescendant(dragNode.path, props.node.path)) {
      setDropTarget(true);
    }
  }

  function handlePointerLeave() {
    setDropTarget(false);
  }

  async function handlePointerUp() {
    if (dragActive && dropTarget() && dragNode && dragNode.path !== props.node.path) {
      const sourceParent = dragNode.parentPath || null;
      try {
        await moveEntry(dragNode.path, props.node.path);
        refreshChildren();
        if (sourceParent) setRefreshDir(sourceParent);
      } catch (err) {
        setOperationError(`Move failed: ${String(err)}`);
      }
    }
    setDropTarget(false);
  }

  function showMenu(x:number,y:number) {
    const root=props.workspaceRoot || "";
    setCtxMenu({x,y,path:props.node.path,relativePath:root?relativeTo(root,props.node.path):props.node.path,name:props.node.name,isDir:props.node.is_dir,parentPath:props.node.parentPath,onRename:startRename,onDeleted:()=>{if(props.node.parentPath)setRefreshDir(props.node.parentPath);}});
  }
  function handleTreeKeyDown(e: KeyboardEvent) {
    if (renaming()) return;
    e.stopPropagation();
    const el=e.currentTarget as HTMLElement, tree=el.closest('[role="tree"]');
    const items=Array.from(tree?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []), index=items.indexOf(el);
    const focus=(at:number)=>items[Math.max(0,Math.min(items.length-1,at))]?.focus();
    if (["ArrowDown","ArrowUp","Home","End"].includes(e.key)) {e.preventDefault();focus(e.key==="Home"?0:e.key==="End"?items.length-1:index+(e.key==="ArrowDown"?1:-1));}
    else if(e.key==="F2"){e.preventDefault();startRename();}
    else if(e.key==="ContextMenu" || (e.shiftKey&&e.key==="F10")){e.preventDefault();const r=el.getBoundingClientRect();showMenu(r.left,r.bottom);}
    else if(e.key==="Enter" || e.key===" "){e.preventDefault();void toggle();}
    else if(e.key==="ArrowRight" && props.node.is_dir){e.preventDefault();if(!expanded())void toggle();else focus(index+1);}
    else if(e.key==="ArrowLeft"){e.preventDefault();if(props.node.is_dir&&expanded())setExpanded(false);else {const parent=items.slice(0,index).reverse().find(item=>Number(item.getAttribute("aria-level"))<props.depth+1);parent?.focus();}}
  }

  return (
    <div>
      <div
        class={`tree-item ${!props.node.is_dir ? "tree-file" : "tree-dir"} ${dropTarget() ? "tree-drop-target" : ""}`}
        style={{ "padding-left": `${(props.depth * 16 + 8) * uiScale()}px` }}
        ref={row} role="treeitem" aria-expanded={props.node.is_dir ? expanded() : undefined} aria-label={props.node.name} aria-level={props.depth + 1}
        tabIndex={-1}
        onFocus={e => { const tree=e.currentTarget.closest('[role="tree"]'); if(tree){tree.setAttribute("tabindex","-1");tree.querySelectorAll<HTMLElement>('[role="treeitem"]').forEach(item=>item.tabIndex=item===e.currentTarget?0:-1);} }}
        onClick={handleClick}
        onKeyDown={handleTreeKeyDown}
        onPointerDown={handlePointerDown}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerUp={handlePointerUp}
        onContextMenu={(e) => {
          e.preventDefault();
          showMenu(e.clientX,e.clientY);
        }}
      >
        <span class="file-icon">
          {props.node.is_dir ? (expanded() ? "v" : ">") : "#"}
        </span>
        <Show when={renaming()} fallback={renderNodeLabel()}>
          <input
            class="tree-rename-input" disabled={busy()} aria-label={`Rename ${props.node.name}`}
            value={renameValue()}
            onInput={(e) => setRenameValue(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") { e.preventDefault(); endRename(); }
              e.stopPropagation();
            }}
            onBlur={commitRename}
            onClick={(e) => e.stopPropagation()}
            ref={(el) => setTimeout(() => { el.focus(); el.select(); }, 0)}
          />
        </Show>
      </div>
      <Show when={operationError()}><div class="sidebar-error" role="alert">{operationError()} <button onClick={() => void loadChildren()}>Refresh</button></div></Show>
      <Show when={expanded()}>
        <div role="group">
          <Show when={props.creatingChild}>
            <div
              class="tree-item tree-file"
              style={{ "padding-left": `${(props.depth + 1) * 16 + 8}px` }}
            >
              <span class="file-icon">{props.creatingChild!.type === "folder" ? ">" : "#"}</span>
              <input
                class="tree-rename-input" disabled={busy()}
                placeholder={props.creatingChild!.type === "folder" ? "folder name" : "file name"}
                onKeyDown={(e) => {
                  const creating = props.creatingChild;
                  if (e.key === "Enter" && creating) commitCreate(e.currentTarget.value, creating.type);
                  if (e.key === "Escape") props.onCreatingChildDone?.();
                  e.stopPropagation();
                }}
                onBlur={(e) => {
                  const creating = props.creatingChild;
                  if (creating) commitCreate(e.currentTarget.value, creating.type);
                }}
                onClick={(e) => e.stopPropagation()}
                ref={(el) => setTimeout(() => el.focus(), 0)}
              />
            </div>
          </Show>
          <For each={children()}>
            {(child) => (
              <TreeItem
                node={child}
                depth={props.depth + 1}
                onFileSelect={props.onFileSelect}
                onMoved={props.onMoved}
                workspaceRoot={props.workspaceRoot}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
};

// ── Context menu + Delete modal ────────────────────────────────

export const SidebarContextMenu: Component = () => {
  const outside=(e:MouseEvent)=>{if(!(e.target as Element)?.closest(".ctx-menu"))dismissCtxMenu();};
  document.addEventListener("mousedown",outside);
  onCleanup(()=>{document.removeEventListener("mousedown",outside);setCtxMenu(null);setDeleteConfirm(null);});
  const [deleteError, setDeleteError] = createSignal("");
  const [deleting, setDeleting] = createSignal(false);
  const [lastTrashed, setLastTrashed] = createSignal<string | null>(null);
  let ctxMenuRef: HTMLDivElement | undefined;
  let deleteModalRef: HTMLDivElement | undefined;

  const ctxTrap = createFocusTrap(() => ctxMenuRef, () => setCtxMenu(null));
  const deleteTrap = createFocusTrap(() => deleteModalRef, () => {if(!deleting())setDeleteConfirm(null);});

  const positionMenu=()=>{const m=ctxMenu();if(!m||!ctxMenuRef)return;const rect=ctxMenuRef.getBoundingClientRect(),p=clampMenu(m.x,m.y,rect.width,rect.height);ctxMenuRef.style.left=`${p.left}px`;ctxMenuRef.style.top=`${p.top}px`;};
  window.addEventListener("resize",positionMenu);onCleanup(()=>window.removeEventListener("resize",positionMenu));
  createEffect(on(ctxMenu, (m) => { if (m) {ctxTrap.activate();requestAnimationFrame(positionMenu);} else ctxTrap.deactivate(); }));
  createEffect(on(deleteConfirm, (d) => { if (d) { setDeleteError(""); deleteTrap.activate(); } else deleteTrap.deactivate(); }));

  return (
    <>
      <Show when={lastTrashed()}><div class="sidebar-error" role="status">Moved to Trash. Open drafts remain available. <button onClick={async () => { const {revealItemInDir} = await import("@tauri-apps/plugin-opener"); try { await revealItemInDir(lastTrashed()!); } catch (error) { showError(String(error)); } }}>Show in Trash</button></div></Show>
      <Show when={ctxMenu()}>
        {(() => {
          const menu = ctxMenu()!;
          return (
            <div
              ref={ctxMenuRef}
              class="ctx-menu"
              role="menu" aria-label="File actions"
              onKeyDown={e=>{const buttons=Array.from(ctxMenuRef?.querySelectorAll<HTMLButtonElement>("button")??[]);if(["ArrowDown","ArrowUp","Home","End"].includes(e.key)){e.preventDefault();const i=buttons.indexOf(document.activeElement as HTMLButtonElement);buttons[e.key==="Home"?0:e.key==="End"?buttons.length-1:(i+(e.key==="ArrowDown"?1:buttons.length-1))%buttons.length]?.focus();}}}
              style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
            >
              <button
                role="menuitem" class="ctx-menu-item"
                onClick={() => {
                  navigator.clipboard.writeText(menu.path);
                  setCtxMenu(null);
                }}
              >
                Copy Path
              </button>
              <button
                role="menuitem" class="ctx-menu-item"
                onClick={() => {
                  navigator.clipboard.writeText(menu.relativePath);
                  setCtxMenu(null);
                }}
              >
                Copy Relative Path
              </button>
              <button
                role="menuitem" class="ctx-menu-item"
                onClick={() => {
                  menu.onRename?.();
                  setCtxMenu(null);
                }}
              >
                Rename
              </button>
              <button role="menuitem" class="ctx-menu-item" onClick={async()=>{setCtxMenu(null);const {open}=await import("@tauri-apps/plugin-dialog");try{const destination=await open({directory:true,title:"Move to folder"});if(typeof destination==="string"){await moveEntry(menu.path,destination);setRefreshDir("*");}}catch(e){showError(`Move failed: ${String(e)}`);}}}>Move to folder…</button>
              <div class="ctx-menu-separator" />
              <button
                role="menuitem" class="ctx-menu-item ctx-menu-item-danger"
                onClick={(e) => {
                  e.stopPropagation();
                  const info = { path: menu.path, name: menu.name, isDir: menu.isDir, onDeleted: menu.onDeleted };
                  setCtxMenu(null);
                  // Delay so the modal doesn't render during the same click event
                  requestAnimationFrame(() => setDeleteConfirm(info));
                }}
              >
                Move to Trash
              </button>
            </div>
          );
        })()}
      </Show>

      <Show when={deleteConfirm()}>
        {(() => {
          const info = deleteConfirm()!;
          return (
            <div class="delete-modal-backdrop" onClick={() => {if(!deleting())setDeleteConfirm(null);}}>
              <div ref={deleteModalRef} class="delete-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-modal-title" aria-describedby="delete-modal-body" onClick={(e) => e.stopPropagation()}>
                <div id="delete-modal-title" class="delete-modal-title">Move {info.isDir ? "Folder" : "File"} to Trash</div>
                <div id="delete-modal-body" class="delete-modal-body">
                  Move <strong>{info.name}</strong> to Trash?
                  {info.isDir && <span> Its contents will move with it.</span>}
                  <br />You can restore it from Trash in Finder.
                </div>
                <Show when={deleteError()}><p role="alert">{deleteError()}</p></Show>
                <div class="delete-modal-actions">
                  <button class="delete-modal-btn delete-modal-cancel" onClick={() => {if(!deleting())setDeleteConfirm(null);}}>
                    Cancel
                  </button>
                  <button
                    class="delete-modal-btn delete-modal-confirm" disabled={deleting()}
                    onClick={async () => {
                      if (deleting()) return;
                      setDeleting(true); setDeleteError("");
                      try {
                        setLastTrashed(await deleteEntry(info.path));
                        info.onDeleted?.();
                        setDeleteConfirm(null);
                      } catch (err) {
                        setDeleteError(`Could not move to Trash: ${String(err)}`);
                      } finally { setDeleting(false); }
                    }}
                  >
                    Move to Trash
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </Show>
    </>
  );
};
