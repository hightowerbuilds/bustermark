/** Backing pixels depend on the viewport, never on image zoom. */
export function canvasBudget(width:number,height:number,dpr:number) {
  const w=Math.max(1,width),h=Math.max(1,height);
  const scale=Math.min(Math.max(1,dpr||1),2,4096/w,4096/h,Math.sqrt(4_000_000/(w*h)));
  return {width:Math.max(1,Math.floor(w*scale)),height:Math.max(1,Math.floor(h*scale)),scale};
}
