import { type Component, type JSX, For, Show, createSignal, onMount, onCleanup } from "solid-js";
import { createPointerDrag } from "../lib/pointer-drag";
import { uiScale } from "../lib/ui-scale";
import { useBuster } from "../lib/buster-context";
import { splitSide } from "../lib/split-view";
import type { Tab } from "../lib/tab-types";
import WritingToolbar from "./WritingToolbar";
import WelcomeScreen from "./WelcomeScreen";
import ShaderBackground from "./ShaderBackground";

interface PanelLayoutProps { renderPanel: (tab: Tab, active: boolean) => JSX.Element }
/** Stable tab hosts preserve editors and shell sessions while inactive. */
const PanelLayout: Component<PanelLayoutProps> = props => {
  const { store, actions, backgrounds } = useBuster();
  let viewport!: HTMLDivElement;
  const drag = createPointerDrag();
  const [width, setWidth] = createSignal(0);
  onMount(() => {const observer=new ResizeObserver(entries=>setWidth(entries[0]?.contentRect.width ?? 0));observer.observe(viewport);onCleanup(()=>observer.disconnect());});
  const compactSplit=()=>!!store.splitView && width()>0 && width()<640*uiScale();
  const ratio=()=> {const minimum=Math.min(.5,320*uiScale()/Math.max(1,width()));return Math.max(minimum,Math.min(1-minimum,store.splitView?.ratio ?? .5));};
  const visibleTab = (id: string) => store.splitView && !compactSplit()
    ? !!splitSide(store.splitView, id) : store.activeTabId === id;
  const activeNote = () => store.tabs.find(tab => tab.id === store.activeTabId)?.type === "file";
  const showBackground = () => !!backgrounds.selected() && store.tabs.some(tab => visibleTab(tab.id) && tab.type === "file");
  function startResize(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const bounds = viewport.getBoundingClientRect();
    if (!bounds.width) return;
    drag(event, e => actions.setSplitRatio((e.clientX - bounds.left) / bounds.width));
  }
  return <div class="writing-workspace" classList={{ "has-shader-background": showBackground() }}>
    <Show when={activeNote()}>
      <WritingToolbar />
    </Show>
    <Show when={compactSplit()}><nav class="compact-split-nav" aria-label="Split panes"><span>One pane at this window size</span><For each={[store.splitView!.leftTabId,store.splitView!.rightTabId]}>{id=><button aria-pressed={store.activeTabId===id} onClick={()=>actions.switchToTab(id)}>{store.tabs.find(t=>t.id===id)?.name}</button>}</For></nav></Show>
    <div class="tab-viewport" ref={viewport} classList={{ "is-split": !!store.splitView }}>
      <Show when={showBackground()}><ShaderBackground /></Show>
      <Show when={store.tabs.length === 0}><WelcomeScreen /></Show>
      <For each={store.tabs.map(tab => tab.id)}>{tabId => {
        const tab = () => store.tabs.find(tab => tab.id === tabId)!;
        const active = () => store.activeTabId === tabId;
        const side = () => store.splitView && !compactSplit() ? splitSide(store.splitView, tabId) : null;
        const otherTabId = () => side() === "left" ? store.splitView?.rightTabId : store.splitView?.leftTabId;
        return <div class="tab-content" classList={{ "is-active": active(), "is-split-pane": !!side() }}
          id={`content-${tabId}`} role="tabpanel" aria-labelledby={`tab-${tabId}`}
          data-pane={side() ?? undefined}
          style={{ display: visibleTab(tabId) ? undefined : "none",
            left: side() === "right" ? `${ratio() * 100}%` : "0",
            right: side() === "left" ? `${(1 - ratio()) * 100}%` : "0" }}
          aria-hidden={!visibleTab(tabId)}
          onPointerDown={() => { if (!active()) actions.switchToTab(tabId, { focus: false }); }}
          onFocusIn={() => { if (!active()) actions.switchToTab(tabId, { focus: false }); }}>
          <Show when={side()}>
            <div class="split-pane-header">
              <select aria-label={`${side() === "left" ? "Left" : "Right"} pane tab`} value={tabId}
                onChange={event => actions.switchToTab(event.currentTarget.value, { pane: side()!, focus: true })}>
                <For each={store.tabs.filter(t => t.id !== otherTabId())}>{t => <option value={t.id}>{t.name}</option>}</For>
              </select>
              <button aria-label={`Expand ${tab().name}`} title="Show only this tab"
                onClick={() => actions.closeSplitView(tabId)}>↗</button>
              <button aria-label={`Close ${tab().name}`} title="Close tab"
                onClick={() => actions.handleTabClose(tabId)}>×</button>
            </div>
          </Show>
          {props.renderPanel(tab(), active())}
        </div>;
      }}</For>
      <Show when={store.splitView && !compactSplit()}>
        <div class="split-view-divider" role="separator" tabindex="0" aria-label="Resize panes"
          aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75}
          aria-valuenow={Math.round(ratio() * 100)}
          style={{ left: `${ratio() * 100}%` }}
          onPointerDown={startResize} onDblClick={() => actions.setSplitRatio(0.5)}
          onKeyDown={event => {
            const delta = event.shiftKey ? 0.1 : 0.02;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              actions.setSplitRatio((store.splitView?.ratio ?? 0.5) + (event.key === "ArrowLeft" ? -delta : delta));
            } else if (event.key === "Home") { event.preventDefault(); actions.setSplitRatio(0.5); }
          }} />
      </Show>
    </div>
  </div>;
};
export default PanelLayout;
