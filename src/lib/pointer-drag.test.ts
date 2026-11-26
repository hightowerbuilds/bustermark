// @vitest-environment jsdom
import {createRoot} from 'solid-js';
import {afterEach,expect,it,vi} from 'vitest';
import {createPointerDrag,clampMenu} from './pointer-drag';
afterEach(()=>{document.body.style.cssText='';});
function pointer(type:string,id=1){const e=new MouseEvent(type,{button:0,bubbles:true});Object.defineProperty(e,'pointerId',{value:id});return e as PointerEvent;}
it.each(['pointercancel','blur','Escape','dispose'])('restores styles and removes handlers on %s',kind=>{
 let dispose!:()=>void,drag!:ReturnType<typeof createPointerDrag>;
 createRoot(d=>{dispose=d;drag=createPointerDrag();});
 document.body.style.cursor='crosshair';document.body.style.userSelect='text';
 const move=vi.fn(),end=vi.fn();drag(pointer('pointerdown'),move,end);
 window.dispatchEvent(pointer('pointermove',2));expect(move).not.toHaveBeenCalled();
 window.dispatchEvent(pointer('pointermove'));expect(move).toHaveBeenCalledTimes(1);
 if(kind==='dispose')dispose();else if(kind==='Escape')window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));else window.dispatchEvent(pointer(kind));
 expect(end).toHaveBeenCalledWith(true);expect(document.body.style.cursor).toBe('crosshair');expect(document.body.style.userSelect).toBe('text');
 window.dispatchEvent(pointer('pointermove'));expect(move).toHaveBeenCalledTimes(1);dispose();expect(end).toHaveBeenCalledTimes(1);
});
it('clamps menus at all edges, including a larger menu than the viewport',()=>{
 expect(clampMenu(799,599,200,300,800,600)).toEqual({left:596,top:296});
 expect(clampMenu(-20,-10,900,700,800,600)).toEqual({left:4,top:4});
});
