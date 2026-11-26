import {expect,it} from "vitest";
import {DiskCache} from "./disk-cache";
it("bounds closed-file retention and transfers subtree identities without retaining old keys",()=>{
 const cache=new DiskCache(1000);
 for(let i=0;i<100;i++)cache.set(`/Notes/${i}`,"x".repeat(100));
 expect(cache.sizeBytes).toBeLessThanOrEqual(1000);expect(cache.count).toBe(5);
 cache.set("/Notes/current","latest saved text");cache.move("/Notes","/Moved");expect(cache.get("/Notes/current")).toBeUndefined();expect(cache.get("/Moved/current")).toBe("latest saved text");
 cache.delete("/Moved/current");expect(cache.get("/Moved/current")).toBeUndefined();cache.move("/Moved",null);expect(cache.sizeBytes).toBe(0);
 cache.set("/huge","x".repeat(1000));expect(cache.count).toBe(0);
});
