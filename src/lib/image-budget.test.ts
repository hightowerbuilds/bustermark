import {expect,it} from "vitest";
import {canvasBudget} from "./image-budget";
it("caps allocation independent of zoom, high DPR and oversized viewports",()=>{
 for(const dpr of [1,2,3,4])for(const [w,h] of [[800,600],[8000,6000],[32000,1000]]){
  const b=canvasBudget(w,h,dpr);expect(b.width*b.height).toBeLessThanOrEqual(4_000_000);expect(b.width).toBeLessThanOrEqual(4096);expect(b.height).toBeLessThanOrEqual(4096);
 }
});
