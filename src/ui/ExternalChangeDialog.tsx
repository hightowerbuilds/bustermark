import { Component, Show, createEffect, on, onCleanup } from "solid-js";
import { createFocusTrap } from "../lib/a11y";

export type ExternalChangeResult = "keep-mine" | "load-disk" | "dismiss" | "review";

interface Props {
  visible: boolean;
  fileName: string;
  dismissed: boolean;
  revision: number;
  mineText: string;
  diskText: string | null;
  onResult: (result: ExternalChangeResult, revision: number) => void;
}

const ExternalChangeDialog: Component<Props> = (props) => {
  let dialogRef: HTMLDivElement | undefined;
  let displayedRevision = props.revision;
  const open = () => props.visible && !props.dismissed;
  createEffect(() => { displayedRevision = props.revision; });
  const choose = (result: ExternalChangeResult) => props.onResult(result, displayedRevision);

  const trap = createFocusTrap(
    () => dialogRef,
    () => choose("dismiss"),
  );

  createEffect(on(open, (visible) => {
    if (visible) trap.activate();
    else trap.deactivate();
  }));
  onCleanup(() => { if (open()) trap.deactivate(); });

  return (
    <>
    <Show when={props.visible && props.dismissed}>
      <div class="external-change-notice" role="status">
        <span>Saving paused for <strong>{props.fileName}</strong>. Your writing remains open.</span>
        <button class="dirty-close-btn" onClick={() => choose("review")}>Review conflict</button>
      </div>
    </Show>
    <Show when={open()}>
      <div class="dirty-close-overlay" onClick={() => choose("dismiss")}>
        <div
          ref={dialogRef}
          class="dirty-close-dialog external-change-dialog"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="ext-change-title"
          aria-describedby="ext-change-message"
          onClick={(e) => e.stopPropagation()}
        >
          <div class="dirty-close-title" id="ext-change-title">Review File Versions</div>
          <div class="dirty-close-message" id="ext-change-message">
            <strong>{props.fileName}</strong>{" "}
            {props.diskText === null
              ? "has unsaved writing, but its disk version could not be read."
              : "has unsaved writing that differs from the disk version."}{" "}
            Saving this file is paused until you choose. Review Later keeps your writing open and leaves the disk file untouched.
          </div>
          <details class="external-change-compare">
            <summary>Compare versions</summary>
            <div class="external-change-versions">
              <label>Your unsaved writing<textarea readOnly value={props.mineText} rows={8} /></label>
              <Show when={props.diskText !== null} fallback={<p>The disk version is unavailable. Your recovered writing remains open; replacing the disk file is an explicit overwrite.</p>}>
                <label>Disk version<textarea readOnly value={props.diskText ?? ""} rows={8} /></label>
              </Show>
            </div>
          </details>
          <div class="dirty-close-buttons">
            <button class="dirty-close-btn cancel" onClick={() => choose("dismiss")}>
              Review Later
            </button>
            <button class="dirty-close-btn discard" onClick={() => choose("keep-mine")}>
              Replace Disk with Mine
            </button>
            <button class="dirty-close-btn" disabled={props.diskText === null} onClick={() => choose("load-disk")}>
              Load Disk Version
            </button>
          </div>
        </div>
      </div>
    </Show>
    </>
  );
};

export default ExternalChangeDialog;
