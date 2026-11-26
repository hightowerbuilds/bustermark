import {For,Show,createSignal} from "solid-js";
import {openPath} from "@tauri-apps/plugin-opener";
import {useBuster} from "../lib/buster-context";
import {showError} from "../lib/notify";
import "./WelcomeScreen.css";
import WelcomeAscii from "./WelcomeAscii";
export default function WelcomeScreen(){
 const {store,setStore,actions}=useBuster();
 const [tips,setTips]=createSignal((()=>{try{return localStorage.getItem("bustermark-welcome-tips")!=="hidden";}catch{return true;}})());
 const toggle=()=>{setTips(v=>!v);try{localStorage.setItem("bustermark-welcome-tips",tips()?"show":"hidden");}catch{}};
 return <section class="welcome-screen" aria-label="BusterMark welcome screen"><div class="welcome-content"><WelcomeAscii/>
 <h1>A place to write</h1><div class="welcome-actions"><button onClick={()=>actions.createNewFile()}>New note</button><button onClick={()=>{setStore("paletteInitialQuery","");setStore("paletteVisible",true);}}>Open / recent notes</button><button onClick={actions.createAiTab}>Set up assistant</button><button onClick={()=>window.dispatchEvent(new Event("buster-help"))}>Help</button></div>
 <Show when={store.notesRoot}><p class="welcome-location">Notes: <button onClick={()=>void openPath(store.notesRoot!).catch(e=>showError(String(e)))}>{store.notesRoot}</button></p></Show>
 <Show when={store.recentFiles.length}><ul class="welcome-recent" aria-label="Recent notes"><For each={store.recentFiles.slice(0,5)}>{file=><li><button title={file.path} onClick={()=>void actions.openFile(file.path)}>{file.name}</button></li>}</For></ul></Show>
 <Show when={tips()}><p>Notes in your Notes folder autosave after a pause. Files elsewhere follow your autosave setting.</p><p>Quick Open finds documents. Use # for content search or &gt; for commands. AI is optional.</p></Show><button class="welcome-tips" aria-expanded={tips()} onClick={toggle}>{tips()?"Hide tips":"Show tips"}</button>
 </div></section>;
}
