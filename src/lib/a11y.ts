import { createSignal, getOwner, onCleanup } from "solid-js";

type Trap = {container(): HTMLElement | null | undefined; close(): void; previous: HTMLElement | null};
const stack: Trap[] = [];
const [modalDepth, setModalDepth] = createSignal(0);
export const hasModal = () => modalDepth() > 0;
const focusable = (trap: Trap) => Array.from(trap.container()?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? [])
  .filter(node => !node.matches(':disabled, [hidden]') && !node.closest('[hidden], [inert]') && getComputedStyle(node).display !== "none" && getComputedStyle(node).visibility !== "hidden");
function modalKey(event: KeyboardEvent) {
  const trap = stack[stack.length - 1]; if (!trap) return;
  const container = trap.container();
  if (!container?.isConnected) return;
  if (event.key === "Escape") {event.preventDefault();event.stopImmediatePropagation();trap.close();return;}
  if (event.key === "Tab") {
    const items=focusable(trap), first=items[0], last=items[items.length - 1];
    if (!first) {event.preventDefault(); container.tabIndex=-1;container.focus();return;}
    if (!container.contains(document.activeElement) || (event.shiftKey ? document.activeElement===first : document.activeElement===last)) {
      event.preventDefault();(event.shiftKey ? last! : first).focus();
    }
  }
  // Stop app-level handlers reached by bubbling; native editing shortcuts retain their defaults.
  if (event.metaKey || event.ctrlKey) event.stopPropagation();
}
function modalFocus(event: FocusEvent) {
  const trap=stack[stack.length - 1], target=event.target;
  if (!trap?.container()?.isConnected || !(target instanceof Node) || trap.container()!.contains(target)) return;
  (focusable(trap)[0] ?? trap.container())?.focus({preventScroll:true});
}
export function createFocusTrap(getContainer: () => HTMLElement | null | undefined, onClose: () => void) {
  const trap: Trap={container:getContainer,close:onClose,previous:null};
  let active=false;
  function activate() {
    if(active) return;
    active=true;trap.previous=document.activeElement as HTMLElement | null;stack.push(trap);setModalDepth(stack.length);
    if(stack.length===1){document.addEventListener("keydown",modalKey,true);document.addEventListener("focusin",modalFocus,true);}
    requestAnimationFrame(()=>{if(active && stack[stack.length - 1]===trap) (focusable(trap)[0] ?? getContainer())?.focus();});
  }
  function deactivate() {
    if(!active)return;
    active=false;const top=stack[stack.length - 1]===trap;stack.splice(stack.indexOf(trap),1);setModalDepth(stack.length);
    if(!stack.length){document.removeEventListener("keydown",modalKey,true);document.removeEventListener("focusin",modalFocus,true);}
    if(top){const parent=stack[stack.length - 1];const previous=trap.previous;
      const target=previous?.isConnected && (!parent || parent.container()?.contains(previous)) ? previous : parent ? focusable(parent)[0] : document.querySelector<HTMLElement>('.tab-content.is-active [data-tab-focus-target], .tab-content.is-active textarea, .sidebar button');
      target?.focus({preventScroll:true});
    }
    trap.previous=null;
  }
  if(getOwner())onCleanup(deactivate);
  return {activate,deactivate};
}

// ── Live region ─────────────────────────────────────────────────

let liveRegion: HTMLElement | null = null;

function ensureLiveRegion(): HTMLElement {
  if (liveRegion?.isConnected) return liveRegion;
  liveRegion = document.createElement("div");
  liveRegion.id = "a11y-live-region";
  liveRegion.setAttribute("aria-live", "polite");
  liveRegion.setAttribute("aria-atomic", "true");
  liveRegion.setAttribute("role", "status");
  document.body.appendChild(liveRegion);
  return liveRegion;
}

/** Create a debounced version of announce(). */
export function createDebouncedAnnounce(
  delayMs: number,
  priority: "polite" | "assertive" = "polite",
): (text: string) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (text: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => announce(text, priority), delayMs);
  };
}

/** Announce text to screen readers via an aria-live region. */
export function announce(text: string, priority: "polite" | "assertive" = "polite") {
  const region = ensureLiveRegion();
  region.setAttribute("aria-live", priority);
  // Clear and re-set to ensure announcement even for duplicate text
  region.textContent = "";
  requestAnimationFrame(() => {
    region.textContent = text;
  });
}

/** Roving focus and selection for native-button radio groups, including dynamic galleries. */
export function radioGroup(element: HTMLElement) {
  const sync=()=>{
    const buttons=Array.from(element.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    const selected=buttons.find(b=>b.getAttribute("aria-checked")==="true") ?? buttons[0];
    buttons.forEach(b=>{const index=b===selected?0:-1;if(b.tabIndex!==index)b.tabIndex=index;});
  };
  const key=(e:KeyboardEvent)=>{
    if(!["ArrowRight","ArrowDown","ArrowLeft","ArrowUp","Home","End"].includes(e.key))return;
    const buttons=Array.from(element.querySelectorAll<HTMLButtonElement>('[role="radio"]')).filter(b=>!b.disabled);
    if(!buttons.includes(e.target as HTMLButtonElement))return;
    e.preventDefault();e.stopPropagation();const i=buttons.indexOf(e.target as HTMLButtonElement),next=e.key==="Home"?0:e.key==="End"?buttons.length-1:(i+(["ArrowLeft","ArrowUp"].includes(e.key)?buttons.length-1:1))%buttons.length;
    buttons[next]?.focus();buttons[next]?.click();sync();
  };
  const observer=new MutationObserver(sync);observer.observe(element,{subtree:true,childList:true,attributes:true,attributeFilter:["aria-checked"]});
  element.addEventListener("keydown",key);queueMicrotask(sync);
  if(getOwner())onCleanup(()=>{observer.disconnect();element.removeEventListener("keydown",key);});
}

/** Keep one tree entry reachable even when its previously focused item disappears. */
export function treeFocus(element: HTMLElement) {
  const sync=()=>{
    const items=Array.from(element.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    const selected=items.find(item=>item===document.activeElement) ?? items.find(item=>item.tabIndex===0) ?? items[0];
    element.tabIndex=selected?-1:0;
    items.forEach(item=>{item.tabIndex=item===selected?0:-1;});
  };
  const observer=new MutationObserver(sync);observer.observe(element,{subtree:true,childList:true});queueMicrotask(sync);
  if(getOwner())onCleanup(()=>observer.disconnect());
}
