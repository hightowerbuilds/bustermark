import type {ThemePalette} from "./theme";
function rgb(hex:string){const h=hex.slice(1);return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));}
function light(hex:string){const c=rgb(hex).map(v=>{const n=v/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});return .2126*c[0]+.7152*c[1]+.0722*c[2];}
export function contrast(a:string,b:string){const x=light(a),y=light(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
export function onAccent(accent:string){return contrast(accent,"#000000")>=contrast(accent,"#ffffff")?"#000000":"#ffffff";}
function readable(color:string,surfaces:string[],minimum=4.5){
  if(surfaces.every(bg=>contrast(color,bg)>=minimum))return color;
  const start=rgb(color),end=rgb(onAccent(surfaces[0]));
  for(let step=1;step<=100;step++){const candidate="#"+start.map((v,i)=>Math.round(v+(end[i]-v)*step/100).toString(16).padStart(2,"0")).join("");if(surfaces.every(bg=>contrast(candidate,bg)>=minimum))return candidate;}
  return onAccent(surfaces[0]);
}
/** Stored artistic choices remain intact; enabled UI text receives a readable display color. */
export function readablePalette(p:ThemePalette):ThemePalette {
  const surfaces=[p.cssBase,p.cssMantle,p.cssCrust,p.surface0,p.surface1,p.surface2];
  return {...p,text:readable(p.text,surfaces),textDim:readable(p.textDim,surfaces),textMuted:readable(p.textMuted,surfaces),accent:readable(p.accent,surfaces)};
}
