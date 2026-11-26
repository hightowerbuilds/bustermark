// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {createComponent,createSignal} from "solid-js";
import {render} from "solid-js/web";
import CommandPalette from "./CommandPalette";
import {workspaceSearch,listWorkspaceFiles} from "../lib/ipc";
vi.mock("../lib/ipc",()=>({workspaceSearch:vi.fn(),listWorkspaceFiles:vi.fn(async()=>[])}));
let dispose:()=>void;
afterEach(()=>{dispose?.();document.body.replaceChildren();vi.useRealTimers();vi.clearAllMocks();});
const response=(text:string)=>({results:[{path:"/notes/a.md",relative_path:"a.md",line_number:2,col:5,line_content:text}],skipped_files:0,scanned_files:1,truncated:false});
function fixture(open=vi.fn(async()=>true)) {
 const [visible,setVisible]=createSignal(true);const go=vi.fn(),close=vi.fn();
 dispose=render(()=>createComponent(CommandPalette,{get visible(){return visible();},workspaceRoot:"/notes",initialQuery:"#first",onClose:close,onFileSelect:open,onGoToLine:go}),document.body);
 const type=(text:string)=>{const i=document.querySelector("input")!;i.value=text;i.dispatchEvent(new Event("input",{bubbles:true}));};
 return{setVisible,type,go,close,open};
}
it("discards an old query and closed-instance results",async()=>{
 vi.useFakeTimers();let old!:(r:any)=>void,late!:(r:any)=>void;
 vi.mocked(workspaceSearch).mockImplementationOnce(()=>new Promise(r=>old=r)).mockResolvedValueOnce(response("new result")).mockImplementationOnce(()=>new Promise(r=>late=r));
 const f=fixture();await vi.advanceTimersByTimeAsync(300);f.type("#second");await vi.advanceTimersByTimeAsync(300);
 old(response("old result"));await Promise.resolve();expect(document.body.textContent).toContain("new result");expect(document.body.textContent).not.toContain("old result");
 f.type("#third");await vi.advanceTimersByTimeAsync(300);f.setVisible(false);late(response("late result"));await Promise.resolve();expect(document.body.textContent).not.toContain("late result");
});
it.each(["click","Enter"])("waits for open before navigating via %s, and preserves current note on failure",async mode=>{
 vi.useFakeTimers();vi.mocked(workspaceSearch).mockResolvedValue(response("match"));let finish!:(b:boolean)=>void;
 const f=fixture(vi.fn(()=>new Promise<boolean>(r=>finish=r)));await vi.advanceTimersByTimeAsync(300);
 const pick=()=>mode==="click"?document.querySelector<HTMLElement>(".palette-item")!.click():document.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
 pick();expect(f.go).not.toHaveBeenCalled();finish(false);await Promise.resolve();await Promise.resolve();expect(f.go).not.toHaveBeenCalled();expect(document.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
 pick();finish(true);await Promise.resolve();await Promise.resolve();expect(f.go).toHaveBeenCalledWith(2,5);expect(f.close).toHaveBeenCalledOnce();
});
it("filters the latest typed query when initial file listing arrives",async()=>{
 let finish!:(r:any)=>void;vi.mocked(listWorkspaceFiles).mockImplementationOnce(()=>new Promise(r=>finish=r));const f=fixture();f.type("zebra");
 finish([{path:"/a",name:"apple",relative_path:"apple"},{path:"/z",name:"zebra",relative_path:"zebra"}]);await Promise.resolve();
 expect(document.querySelectorAll(".palette-item")).toHaveLength(1);expect(document.querySelector(".palette-item")?.textContent).toContain("zebra");
});
