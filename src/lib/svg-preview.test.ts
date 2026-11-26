// @vitest-environment jsdom
import {expect,it} from 'vitest';
import {svgPreview} from './svg-preview';
const data=(s:string)=>'data:image/svg+xml;base64,'+btoa(s);
it('preflights a bounded static vector without decoding pixels',()=>{
 expect(svgPreview(data('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="red"/></svg>'))).toMatchObject({width:200,height:100});
});
it.each(['<script>alert(1)</script>','<image href="https://example.com/image"/>','<use href="file:///tmp/a"/>','<rect onload="alert(1)"/>','<rect fill="url(https://example.com)"/>'])('rejects embedded or external SVG content',content=>{
 expect(()=>svgPreview(data(`<svg width="100" height="100">${content}</svg>`))).toThrow();
});
it('refuses excessive dimensions before image allocation',()=>{
 expect(()=>svgPreview(data('<svg width="100000" height="100000"/>'))).toThrow('16-megapixel');
});
