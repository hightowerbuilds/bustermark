/**
 * CanvasStatusBar — canvas-rendered status bar.
 *
 * Shows the "BusterMark" label, loading state, cursor position, word count,
 * line count, line ending, and filename.
 */

import { Component, createSignal, createEffect, onCleanup } from "solid-js";
import CanvasChrome, { CHROME_FONT, type HitRegion, type PaintFn } from "./canvas-chrome";
import { onAccent } from "../lib/contrast";
import { useBuster } from "../lib/buster-context";

// ── Props ────────────────────────────────────────────────────────────

interface CanvasStatusBarProps {
  line: number;
  col: number;
  totalLines: number;
  fileName: string | null;
  fileLoading?: boolean;
  lineEnding?: string | null;
  /** Already formatted, e.g. "340 words" or "12 of 340 words". */
  wordCount?: string | null;
}

// ── Constants ────────────────────────────────────────────────────────

const BAR_H = 24;
const FONT = `12px ${CHROME_FONT}`;
const PAD = 8;
const ITEM_GAP = 12;

// ── Component ────────────────────────────────────────────────────────

const CanvasStatusBar: Component<CanvasStatusBarProps> = (props) => {
  // Animated dots for loading states (ticks every 400ms while loading)
  const [dotPhase, setDotPhase] = createSignal(0);
  let dotTimer: ReturnType<typeof setInterval> | undefined;

  createEffect(() => {
    const needsAnim = props.fileLoading;
    if (needsAnim && !dotTimer) {
      dotTimer = setInterval(() => setDotPhase(p => (p + 1) % 4), 400);
    } else if (!needsAnim && dotTimer) {
      clearInterval(dotTimer);
      dotTimer = undefined;
      setDotPhase(0);
    }
  });
  onCleanup(() => { if (dotTimer) clearInterval(dotTimer); });

  const dots = () => ".".repeat(dotPhase() || 0);

  const { store } = useBuster();
  const paint: PaintFn = (ctx, w, h) => {
    // Drawn in the accent color. Reading palette fields (not CSS variables) repaints the
    // canvas when the color scheme changes.
    const accent = store.palette.accent;
    const textOnAccent = onAccent(accent);
    const regions: HitRegion[] = [];
    ctx.fillStyle=accent;ctx.fillRect(0,0,w,h);ctx.fillStyle=textOnAccent;ctx.font=FONT;ctx.textBaseline="middle";ctx.textAlign="left";
    let x=PAD;
    const draw=(text:string)=>{const width=ctx.measureText(text).width;if(x+width>w-PAD)return false;ctx.fillText(text,x,h/2);x+=width+ITEM_GAP;return true;};
    const name=props.fileName||"BusterMark";
    let short=name;
    while(short.length>1&&ctx.measureText(short+"…").width>Math.min(w*.45,240))short=short.slice(0,-1);
    draw(short===name?name:short+"…");
    if(props.fileLoading)draw(`Loading${dots()}`);
    if(props.fileName)draw(`Ln ${props.line+1}, Col ${props.col+1}`);
    if(props.wordCount)draw(props.wordCount);
    draw(`${props.totalLines} lines`);
    if(props.lineEnding)draw(props.lineEnding);
    return regions;
  };

  // Canvas text is invisible to assistive technology, so the label carries the document details.
  const label = () => ["Status bar", props.fileName && `Ln ${props.line + 1}, Col ${props.col + 1}`, props.wordCount,
    props.fileName && `${props.totalLines} lines`, props.fileName].filter(Boolean).join(", ");

  return (
    <CanvasChrome
      class="status-bar"
      height={BAR_H}
      paint={paint}
      role="status"
      aria-label={label()}
    />
  );
};

export default CanvasStatusBar;
