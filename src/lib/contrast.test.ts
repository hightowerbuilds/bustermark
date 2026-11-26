import {expect,it} from "vitest";
import {contrast,onAccent,readablePalette} from "./contrast";
import {CATPPUCCIN,LIGHT_THEME,generatePalette} from "./theme";
it("keeps helpers readable on actual surfaces and status text legible on accent",()=>{
 for(const p of [CATPPUCCIN,LIGHT_THEME,...[0,60,120,180,240,300].map(h=>generatePalette(h,{bgGlow:0,cursorGlow:0,vignette:0,grain:0}))]){
 const display=readablePalette(p);
 for(const fg of [display.text,display.textDim,display.textMuted,display.accent])for(const bg of [p.cssBase,p.cssMantle,p.cssCrust,p.surface0,p.surface1,p.surface2])expect(contrast(fg,bg)).toBeGreaterThanOrEqual(4.5);
 expect(contrast(display.accent,onAccent(display.accent))).toBeGreaterThanOrEqual(4.5);
 }
});
