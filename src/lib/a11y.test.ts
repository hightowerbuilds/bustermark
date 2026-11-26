// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {createRoot} from "solid-js";
import {createFocusTrap,hasModal} from "./a11y";
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks();});
it("only the top modal handles Escape, inactive traps do not restore focus, and disposal cleans up",()=>{
 vi.spyOn(window,"requestAnimationFrame").mockImplementation(cb=>{cb(0);return 0;});
 document.body.innerHTML='<button id="origin">Origin</button><div id="a"><button>A1</button><button>A2</button><div id="b"><button>B</button></div></div>';
 const origin=document.querySelector<HTMLButtonElement>("#origin")!,a=document.querySelector<HTMLElement>("#a")!,b=document.querySelector<HTMLElement>("#b")!;
 origin.focus();const unused=createFocusTrap(()=>a,vi.fn());unused.deactivate();expect(document.activeElement).toBe(origin);
 let first!:ReturnType<typeof createFocusTrap>,second!:ReturnType<typeof createFocusTrap>;const closeA=vi.fn(),closeB=vi.fn(()=>second.deactivate());
 const dispose=createRoot(d=>{first=createFocusTrap(()=>a,closeA);second=createFocusTrap(()=>b,closeB);return d;});
 first.activate();first.activate();const parentFocus=document.activeElement;second.activate();expect(hasModal()).toBe(true);
 document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));expect(closeB).toHaveBeenCalledOnce();expect(closeA).not.toHaveBeenCalled();expect(document.activeElement).toBe(parentFocus);
 dispose();expect(hasModal()).toBe(false);expect(document.activeElement).toBe(origin);document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));expect(closeA).not.toHaveBeenCalled();
});

it('maintains one tree tab stop after its focused entry disappears',async()=>{
 const {treeFocus}=await import('./a11y');
 const tree=document.createElement('div');tree.innerHTML='<div role="treeitem" tabindex="-1">A</div><div role="treeitem" tabindex="-1">B</div>';document.body.append(tree);
 const dispose=createRoot(d=>{treeFocus(tree);return d;});await Promise.resolve();
 expect(tree.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
 tree.firstElementChild!.remove();await Promise.resolve();
 expect(tree.firstElementChild!.getAttribute('tabindex')).toBe('0');dispose();
});
it('moves radio selection with arrows and excludes other options from Tab order',async()=>{
 const {radioGroup}=await import('./a11y');
 const group=document.createElement('div');group.innerHTML='<button role="radio" aria-checked="true">One</button><button role="radio" aria-checked="false">Two</button>';document.body.append(group);
 const buttons=[...group.querySelectorAll('button')];buttons.forEach(b=>b.onclick=()=>buttons.forEach(item=>item.setAttribute('aria-checked',String(item===b))));
 const dispose=createRoot(d=>{radioGroup(group);return d;});await Promise.resolve();buttons[0].focus();
 buttons[0].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
 expect(document.activeElement).toBe(buttons[1]);expect(buttons[1].getAttribute('aria-checked')).toBe('true');expect(buttons[0].tabIndex).toBe(-1);dispose();
});
