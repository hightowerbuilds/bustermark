import {createSignal} from "solid-js";
export const [uiScale, setUiScale] = createSignal(1);
export function applyUiScale(percent: number) {
  const scale = Math.max(.5, Math.min(2, Number.isFinite(percent) ? percent / 100 : 1));
  setUiScale(scale);
  document.documentElement.style.fontSize = `${scale * 100}%`;
  document.documentElement.style.setProperty("--ui-scale", String(scale));
}
