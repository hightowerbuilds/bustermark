import {getOwner,onCleanup} from "solid-js";
/** One pointer owns a gesture. Every terminal event restores the pre-gesture styles. */
export function createPointerDrag() {
  let cancel: (()=>void)|undefined;
  if(getOwner())onCleanup(()=>cancel?.());
  return (start:PointerEvent, move:(event:PointerEvent)=>void, end:(cancelled:boolean)=>void=()=>{}, cursor="col-resize")=>{
    cancel?.(); if(start.button!==0)return;
    const id=start.pointerId, before={cursor:document.body.style.cursor,select:document.body.style.userSelect};
    document.body.style.cursor=cursor;document.body.style.userSelect="none";
    const finish=(cancelled:boolean)=>{if(cancel!==abort)return;cancel=undefined;
      window.removeEventListener("pointermove",onMove);window.removeEventListener("pointerup",up);window.removeEventListener("pointercancel",abortPointer);window.removeEventListener("blur",abort);window.removeEventListener("keydown",key,true);
      document.body.style.cursor=before.cursor;document.body.style.userSelect=before.select;end(cancelled);
    };
    const onMove=(e:PointerEvent)=>{if(e.pointerId===id)move(e);};
    const up=(e:PointerEvent)=>{if(e.pointerId===id)finish(false);};
    const abortPointer=(e:PointerEvent)=>{if(e.pointerId===id)finish(true);};
    const abort=()=>finish(true);
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();abort();}};
    cancel=abort;window.addEventListener("pointermove",onMove);window.addEventListener("pointerup",up);window.addEventListener("pointercancel",abortPointer);window.addEventListener("blur",abort);window.addEventListener("keydown",key,true);
    return abort;
  };
}
export function clampMenu(x:number,y:number,width:number,height:number,viewportWidth=window.innerWidth,viewportHeight=window.innerHeight) {
  return {left:Math.max(4,Math.min(x,viewportWidth-width-4)),top:Math.max(4,Math.min(y,viewportHeight-height-4))};
}
