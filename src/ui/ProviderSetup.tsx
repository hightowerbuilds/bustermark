import { openUrl } from "@tauri-apps/plugin-opener";
import { createSignal, Show } from "solid-js";
import { providerName, type AiProvider } from "../lib/ai-oneshot";

const SETUP = {
  claude: { url: "https://code.claude.com/docs/en/setup", login: "claude" },
  codex: { url: "https://github.com/openai/codex#installation-and-setup", login: "codex login" },
  opencode: { url: "https://opencode.ai/docs/", login: "opencode auth login" },
};
export default function ProviderSetup(props: { provider: AiProvider }) {
  const [error, setError] = createSignal("");
  return <div class="ai-setup-guide">
    <button class="as-button" onClick={() => void openUrl(SETUP[props.provider].url).catch(e => setError(String(e)))}>Install {providerName(props.provider)} — official guide</button>
    <p>After installing, run <code>{SETUP[props.provider].login}</code> in Terminal to sign in, then choose Check again. If detection still fails, restart BusterMark.</p>
    <Show when={error()}><p role="alert">Could not open the setup guide: {error()}</p></Show>
  </div>;
}
