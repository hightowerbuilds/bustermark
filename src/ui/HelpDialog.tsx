import {Show,createEffect} from "solid-js";
import {createFocusTrap} from "../lib/a11y";
import AssistantMarkdown from "./AssistantMarkdown";
import guide from "../../docs/user-guide.md?raw";
export default function HelpDialog(props:{visible:boolean;onClose:()=>void}){
 let element!:HTMLElement;const trap=createFocusTrap(()=>element,props.onClose);
 createEffect(()=>props.visible?trap.activate():trap.deactivate());
 return <Show when={props.visible}><div class="dirty-close-overlay" onClick={props.onClose}><section ref={element} class="help-dialog" role="dialog" aria-modal="true" aria-label="BusterMark guide" onClick={e=>e.stopPropagation()}><button onClick={props.onClose}>Close guide</button><AssistantMarkdown text={guide} copyLabel="Copy guide"/></section></div></Show>;
}
