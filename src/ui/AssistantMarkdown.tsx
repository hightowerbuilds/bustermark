import { lexer, type Token } from "marked";
import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { openUrl } from "@tauri-apps/plugin-opener";

export function sourceUrl(value: string): string | null {
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
export default function AssistantMarkdown(props: { text: string; streaming?: boolean; copyLabel?: string }) {
  const tokens = createMemo(() => lexer(props.text));
  const [status, setStatus] = createSignal("");
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setStatus("Copied"); }
    catch (e) { setStatus(`Could not copy: ${String(e)}`); }
  };
  const children = (tokens: Token[] | undefined): JSX.Element => <For each={tokens}>{token}</For>;
  // Render known token types as DOM nodes. Raw HTML is text; images are descriptions,
  // never network requests. Do not use innerHTML, even during incomplete streams.
  const token = (t: Token): JSX.Element => {
    switch (t.type) {
      case "space": return null;
      case "heading": return <p class="as-md-heading" role="heading" aria-level={t.depth}>{children(t.tokens)}</p>;
      case "paragraph": return <p>{children(t.tokens)}</p>;
      case "text": return t.tokens ? children(t.tokens) : t.text;
      case "strong": return <strong>{children(t.tokens)}</strong>;
      case "em": return <em>{children(t.tokens)}</em>;
      case "del": return <del>{children(t.tokens)}</del>;
      case "codespan": return <code>{t.text}</code>;
      case "code": return <div class="as-code"><button onClick={() => void copy(t.text)} aria-label="Copy code">Copy code</button><pre><code>{t.text}</code></pre></div>;
      case "blockquote": return <blockquote>{children(t.tokens)}</blockquote>;
      case "list": { const items = () => <For each={t.items}>{item => <li>{item.task ? (item.checked ? "☑ " : "☐ ") : ""}{children(item.tokens)}</li>}</For>; return t.ordered ? <ol start={t.start || 1}>{items()}</ol> : <ul>{items()}</ul>; }
      case "link": { const url = sourceUrl(t.href); return url ? <a href={url} title={url} onClick={e => { e.preventDefault(); void openUrl(url).catch(err => setStatus(`Could not open source: ${String(err)}`)); }}>{children(t.tokens)}</a> : <span>{children(t.tokens)} (unsupported link)</span>; }
      case "image": return <span>[Image: {t.text || "omitted"}]</span>;
      case "br": return <br />;
      case "hr": return <hr />;
      case "table": return <div class="as-table"><table><thead><tr><For each={t.header}>{cell => <th>{children(cell.tokens)}</th>}</For></tr></thead><tbody><For each={t.rows}>{row => <tr><For each={row}>{cell => <td>{children(cell.tokens)}</td>}</For></tr>}</For></tbody></table></div>;
      default: return t.raw;
    }
  };
  return <div class="as-markdown">{children(tokens())}<Show when={!props.streaming}><button class="as-button" onClick={() => void copy(props.text)}>{props.copyLabel || "Copy reply"}</button></Show><span class="as-copy-status" role="status">{status()}</span></div>;
}
