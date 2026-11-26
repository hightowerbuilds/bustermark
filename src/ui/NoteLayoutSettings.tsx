import {For,Show,createSignal} from "solid-js";
import {useBuster} from "../lib/buster-context";
import type {AppearanceScope,WritingAppearanceValues} from "../lib/writing-appearance";

export default function NoteLayoutSettings() {
  const {appearance,store}=useBuster();
  const [scope,setScope]=createSignal<AppearanceScope>("app"),[tabId,setTabId]=createSignal(""),[error,setError]=createSignal("");
  const notes=()=>store.tabs.filter(t=>t.type==="file");
  const selected=()=>notes().some(t=>t.id===tabId()) ? tabId() : notes()[0]?.id;
  const target=()=>({scope:scope(),revision:appearance.state.revision,...(scope()==="tab"?{tabId:selected()}:scope()==="workspace"?{workspaceId:appearance.workspaceId()!}:{})});
  const values=()=>scope()==="tab"?appearance.forTab(selected()):scope()==="workspace"?{...appearance.state.app,...appearance.state.workspaces[appearance.workspaceId()!]}:appearance.state.app;
  function change(changes:Partial<WritingAppearanceValues>){try{appearance.apply({...target(),changes});setError("");}catch(e){setError(String(e));}}
  const fields=[{key:"columnWidth",label:"Column width (0 fills pane)",min:0,max:1600,step:40},{key:"lineHeight",label:"Line spacing (0 inherits)",min:0,max:2.4,step:.1},...(["Top","Bottom","Left","Right"] as const).map(side=>({key:`padding${side}`,label:`${side} margin`,min:0,max:160,step:4}))];
  return <section class="settings-note-layout" aria-label="Note layout">
    <h3>Note layout</h3>
    <label>Apply to <select value={scope()} onChange={e=>setScope(e.currentTarget.value as AppearanceScope)}><option value="app">Every note — saved default</option><option value="workspace" disabled={!appearance.workspaceId()}>This folder — saved override</option><option value="tab" disabled={!notes().length}>One note — until it closes</option></select></label>
    <Show when={scope()==="tab"}><label>Note <select value={selected()} onChange={e=>setTabId(e.currentTarget.value)}><For each={notes()}>{t=><option value={t.id}>{t.name}</option>}</For></select></label></Show>
    <p class="settings-desc">Defaults and folder choices are saved on this Mac. A one-note override is temporary and ends when that note closes or BusterMark restarts. More specific overrides take precedence.</p>
    <div class="layout-controls"><For each={fields}>{field=><label>{field.label}<input type="number" min={field.min} max={field.max} step={field.step} value={values()[field.key as keyof WritingAppearanceValues] as number} onChange={e=>change({[field.key]:e.currentTarget.valueAsNumber})} /></label>}</For>
    <label>Column alignment <select value={values().alignment} onChange={e=>change({alignment:e.currentTarget.value as "left"|"center"})}><option value="left">Left</option><option value="center">Centered</option></select></label></div>
    <p class="settings-desc">Widths are 320–1600 px or 0 to fill; line spacing is 1.2–2.4 or 0 to inherit. Text Size and Writing Style set the typography.</p>
    <div class="layout-sample" aria-label="Live layout sample" style={{padding:`${values().paddingTop}px ${values().paddingRight}px ${values().paddingBottom}px ${values().paddingLeft}px`}}><p style={{"max-width":values().columnWidth?`${values().columnWidth}px`:undefined,margin:values().alignment==="center"?"0 auto":"0","font-size":`${values().fontSize||store.settings.font_size}px`,"line-height":values().lineHeight||1.6}}>A little room for a clear thought. Adjust the column and spacing to find a comfortable rhythm for your writing.</p></div>
    <button onClick={()=>{try{appearance.reset(target());setError("");}catch(e){setError(String(e));}}}>Reset this scope</button>
    <Show when={error()||appearance.state.warning}><p role="alert">{error()||appearance.state.warning}</p></Show>
  </section>;
}
