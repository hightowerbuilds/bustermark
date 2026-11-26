/** Static, bounded SVG preview. Reject active/external content before browser decoding. */
export function svgPreview(dataUrl: string): {width:number;height:number;url:string} {
  const encoded=dataUrl.slice(dataUrl.indexOf(',')+1);
  if(encoded.length>1_400_000)throw new Error('SVG previews accept up to 1 MiB; export a smaller PNG.');
  const source=new TextDecoder().decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
  const doc=new DOMParser().parseFromString(source,'image/svg+xml'),svg=doc.documentElement;
  if(svg.localName!=='svg'||doc.querySelector('parsererror'))throw new Error('Invalid SVG image.');
  const nodes=[svg,...svg.querySelectorAll('*')];
  if(nodes.length>5000)throw new Error('SVG is too complex to preview; export it as PNG.');
  const allowed=new Set('svg g path rect circle ellipse line polyline polygon text tspan defs linearGradient radialGradient stop clipPath mask use title desc'.split(' '));
  for(const node of nodes){
    if(!allowed.has(node.localName))throw new Error('SVG contains unsupported effects or embedded content; export it as PNG.');
    for(const attribute of [...node.attributes]){
      const name=attribute.localName.toLowerCase(),value=attribute.value.trim();
      if(name.startsWith('on')||name==='style'||(name==='href'&&!/^#[\w.-]+$/.test(value))||(/url\(/i.test(value)&&!/^url\(#[\w.-]+\)$/.test(value)))throw new Error('SVG contains active or external content; export it as PNG.');
    }
  }
  const viewBox=(svg.getAttribute('viewBox')||'').trim().split(/[\s,]+/).map(Number);
  const dimension=(name:string,index:number)=>{const value=svg.getAttribute(name)||'';return /^\d+(\.\d+)?(px)?$/.test(value)?parseFloat(value):viewBox.length===4?viewBox[index]:0;};
  const width=dimension('width',2),height=dimension('height',3);
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>16384||height>16384||width*height>16_000_000)throw new Error('SVG exceeds the 16-megapixel limit or has invalid dimensions.');
  svg.setAttribute('width',String(width));svg.setAttribute('height',String(height));
  return {width,height,url:`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`};
}
