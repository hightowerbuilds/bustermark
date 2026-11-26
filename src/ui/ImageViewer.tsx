import {createSignal,createEffect,onMount,onCleanup,Show,type Component} from "solid-js";
import {invoke} from "@tauri-apps/api/core";
import {readBinaryFile} from "../lib/ipc";
import {svgPreview} from "../lib/svg-preview";
import {canvasBudget} from "../lib/image-budget";

const ImageViewer:Component<{filePath:string;fileName:string}>=props=>{
  let viewport!:HTMLDivElement,canvas:HTMLCanvasElement|undefined,img:HTMLImageElement|undefined;
  const [zoom,setZoom]=createSignal(1),[error,setError]=createSignal(""),[loaded,setLoaded]=createSignal(false),[size,setSize]=createSignal({width:0,height:0,bytes:0});
  let generation=0,frame=0;
  function draw(){
    if(!loaded()||!canvas||!img)return;
    const width=viewport.clientWidth,height=viewport.clientHeight,budget=canvasBudget(width,height,window.devicePixelRatio);
    canvas.width=budget.width;canvas.height=budget.height;canvas.style.width=`${width}px`;canvas.style.height=`${height}px`;
    const ctx=canvas.getContext("2d");if(!ctx)return;
    ctx.setTransform(budget.scale,0,0,budget.scale,0,0);ctx.clearRect(0,0,width,height);
    const w=size().width*zoom(),h=size().height*zoom();
    ctx.drawImage(img,Math.max(0,(width-w)/2)-viewport.scrollLeft,Math.max(0,(height-h)/2)-viewport.scrollTop,w,h);
  }
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};
  function fit(){setZoom(Math.max(.01,Math.min(1,(viewport.clientWidth-24)/size().width,(viewport.clientHeight-24)/size().height)));viewport.scrollTo(0,0);schedule();}
  createEffect(()=>{
    const path=props.filePath,ticket=++generation;setLoaded(false);setError("");
    if(img){img.onload=null;img.onerror=null;img.src="";img=undefined;}
    void(async()=>{try{
      const data=await readBinaryFile(path);if(ticket!==generation)return;
      const svg=data.data_url.startsWith("data:image/svg+xml")?svgPreview(data.data_url):null;
      const [width,height]=svg?[svg.width,svg.height]:await invoke<[number,number]>("image_dimensions",{data:data.data_url.slice(data.data_url.indexOf(",")+1)});if(ticket!==generation)return;
      const image=new Image();img=image;
      image.onload=()=>{if(ticket!==generation)return;setSize({width,height,bytes:data.size});setLoaded(true);queueMicrotask(fit);};
      image.onerror=()=>{if(ticket===generation)setError("This image could not be decoded. Try exporting it as PNG or JPEG.");};image.src=svg?.url ?? data.data_url;
    }catch(e){if(ticket===generation)setError(`Could not preview image: ${String(e)}`);}})();
  });
  createEffect(()=>{zoom();loaded();schedule();});
  onMount(()=>{const observer=new ResizeObserver(schedule);observer.observe(viewport);onCleanup(()=>observer.disconnect());});
  onCleanup(()=>{generation++;cancelAnimationFrame(frame);if(img){img.onload=null;img.onerror=null;img.src="";}if(canvas){canvas.width=0;canvas.height=0;}});
  return <section class="image-viewer" aria-label={`Image ${props.fileName}`}>
    <div class="image-tools"><span title={props.fileName}>{props.fileName}</span><Show when={loaded()}><span>{size().width} × {size().height} · {(size().bytes/1024/1024).toFixed(1)} MB</span><button aria-label="Zoom out image" onClick={()=>setZoom(z=>Math.max(.01,z/1.25))}>−</button><span>{Math.round(zoom()*100)}%</span><button aria-label="Zoom in image" onClick={()=>setZoom(z=>Math.min(20,z*1.25))}>+</button><button onClick={fit}>Fit</button><button onClick={()=>setZoom(1)}>1:1</button></Show></div>
    <div ref={viewport} class="image-viewport" tabindex="0" aria-label="Image viewport; scroll to pan" onScroll={schedule} onWheel={e=>{if(e.ctrlKey||e.metaKey){e.preventDefault();setZoom(z=>Math.max(.01,Math.min(20,z*(e.deltaY>0?.9:1.1))));}}}>
      <Show when={loaded()} fallback={<p role={error()?"alert":"status"}>{error()||"Loading image…"}</p>}>
        <div class="image-surface" style={{width:`${size().width*zoom()}px`,height:`${size().height*zoom()}px`}}><canvas ref={canvas}/></div>
      </Show>
    </div>
  </section>;
};
export default ImageViewer;
