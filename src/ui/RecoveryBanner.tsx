import { Show } from "solid-js";
import { useBuster } from "../lib/buster-context";
export default function RecoveryBanner() {
  const {store, recovery} = useBuster();
  return <Show when={store.sessionWarning}>
    <aside class="recovery-banner" aria-label="Session recovery">
      <p role="alert">{store.sessionWarning}</p>
      <div>
        <button disabled={recovery.busy()} onClick={() => void recovery.retry()}>Retry recovery</button>
        <button disabled={recovery.busy()} onClick={() => void recovery.reveal()}>Show recovery files</button>
        <button disabled={recovery.busy()} onClick={() => void recovery.exportDrafts()}>Export open drafts</button>
        <button disabled={recovery.busy()} onClick={() => void recovery.startFresh()}>Preserve files and start new session…</button>
      </div>
    </aside>
  </Show>;
}
