import { Component, batch, createMemo, createSignal, createEffect, on, onCleanup } from "solid-js";
import type { SearchMatch } from "../lib/ipc";
import type { EditorEngine } from "../editor/engine";
import { createFocusTrap } from "../lib/a11y";

interface FindReplaceProps {
  visible: boolean;
  documentId: string | null;
  engine: EditorEngine | null;
  onClose: () => void;
  onMatchesChange: (matches: SearchMatch[]) => void;
  onCurrentIdxChange?: (idx: number) => void;
  onJumpTo: (line: number, col: number) => void;
}

const FindReplace: Component<FindReplaceProps> = (props) => {
  let findInputRef: HTMLInputElement | undefined;
  let panelRef: HTMLDivElement | undefined;

  const [query, setQuery] = createSignal("");
  const [replacement, setReplacement] = createSignal("");
  const [matches, setMatches] = createSignal<SearchMatch[]>([]);
  const [currentIdx, setCurrentIdx] = createSignal(-1);
  const [showReplace, setShowReplace] = createSignal(false);
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [useRegex, setUseRegex] = createSignal(false);
  const [regexError, setRegexError] = createSignal<string | null>(null);

  const trap = createFocusTrap(() => panelRef, () => props.onClose());
  onCleanup(() => { if (props.visible) trap.deactivate(); });

  // Each set of coordinates belongs to one document, engine and revision.
  // Reading this memo also detects pending changes inside a Solid batch, before
  // the effect below has published new matches to the panel and editor.
  const searchContext = createMemo(() => {
    const engine = props.visible ? props.engine : null;
    return {
      visible: props.visible,
      documentId: props.documentId,
      engine,
      revision: engine?.editSeq(),
      query: query(),
      caseSensitive: caseSensitive(),
      regex: useRegex(),
    };
  });
  let searchedContext: ReturnType<typeof searchContext> | undefined;

  // Focus input when opened
  createEffect(
    on(
      () => props.visible,
      (visible) => {
        if (visible) {
          trap.activate();
          requestAnimationFrame(() => findInputRef?.focus());
        } else {
          trap.deactivate();
        }
      }
    )
  );

  // Broadcast currentIdx changes
  createEffect(on(currentIdx, (idx) => {
    props.onCurrentIdxChange?.(idx);
  }));

  function runSearch(context: ReturnType<typeof searchContext>, jumpToFirst: boolean) {
    const eng = context.engine;
    searchedContext = context;
    if (!eng || !context.query) {
      setMatches([]);
      setCurrentIdx(-1);
      setRegexError(null);
      props.onMatchesChange([]);
      return;
    }

    // Validate regex before searching
    if (context.regex) {
      try {
        new RegExp(context.query, "u");
        setRegexError(null);
      } catch (e) {
        setRegexError((e as Error).message);
        setMatches([]);
        setCurrentIdx(-1);
        props.onMatchesChange([]);
        return;
      }
    } else {
      setRegexError(null);
    }

    const results = eng.findAll(context.query, { caseSensitive: context.caseSensitive, regex: context.regex });
    setMatches(results);
    setCurrentIdx(results.length > 0 ? 0 : -1);
    props.onMatchesChange(results);
    if (jumpToFirst && results.length > 0) {
      props.onJumpTo(results[0].line, results[0].start_col);
    }
  }

  // Edits and tab switches refresh highlights without taking over the cursor.
  // Only opening Find or changing the search itself jumps to the first match.
  createEffect(on(searchContext, (context, previous) => {
    const jumpToFirst = !previous || !previous.visible
      || context.query !== previous.query
      || context.caseSensitive !== previous.caseSensitive
      || context.regex !== previous.regex;
    runSearch(context, jumpToFirst);
  }));

  function currentSearch() {
    const context = searchContext();
    return context.visible && context.engine && context === searchedContext ? context : null;
  }

  function jumpNext() {
    if (!currentSearch()) return;
    const m = matches();
    if (m.length === 0) return;
    const next = (currentIdx() + 1) % m.length;
    setCurrentIdx(next);
    props.onJumpTo(m[next].line, m[next].start_col);
  }

  function jumpPrev() {
    if (!currentSearch()) return;
    const m = matches();
    if (m.length === 0) return;
    const prev = (currentIdx() - 1 + m.length) % m.length;
    setCurrentIdx(prev);
    props.onJumpTo(m[prev].line, m[prev].start_col);
  }

  /** Sticky matching preserves the original full-line context and native $ substitutions. */
  function computeReplacement(line: string, start: number, end: number): string {
    if (!useRegex()) return replacement();
    const re = new RegExp(query(), caseSensitive() ? "uy" : "iuy");
    re.lastIndex = start;
    const updated = line.replace(re, replacement());
    return updated.slice(start, updated.length - (line.length - end));
  }

  const [replaced, setReplaced] = createSignal("");
  function applyReplacements(selected: SearchMatch[]) {
    const eng = currentSearch()?.engine;
    if (!eng || !selected.length) return;
    const original = eng.lines();
    const edits = selected.map(match => ({ ...match,
      text: computeReplacement(original[match.line], match.start_col, match.end_col),
    }));
    const lines = original.slice();
    for (const edit of edits.slice().reverse()) {
      lines[edit.line] = lines[edit.line].slice(0, edit.start_col) + edit.text + lines[edit.line].slice(edit.end_col);
    }
    const first = edits[0];
    const caret = { line: first.line, col: first.start_col };
    batch(() => {
      eng.beginUndoGroup();
      try { eng.replaceDocument(lines.join("\n"), { anchor: caret, head: caret }); }
      finally { eng.endUndoGroup(); }
      setReplaced(`Replaced ${edits.length} ${edits.length === 1 ? "match" : "matches"}`);
    });
  }
  function replaceCurrent() {
    const match = matches()[currentIdx()];
    if (match) applyReplacements([match]);
  }
  function replaceAllMatches() { applyReplacements(matches()); }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      props.onClose();
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      jumpNext();
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      jumpPrev();
    } else if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "c") {
      // Alt+C or Cmd+Alt+C — toggle case sensitivity
      e.preventDefault();
      setCaseSensitive(!caseSensitive());
    } else if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "r") {
      // Alt+R or Cmd+Alt+R — toggle regex
      e.preventDefault();
      setUseRegex(!useRegex());
    }
  }

  return (
    <div
      ref={panelRef}
      class="find-replace"
      style={{ display: props.visible ? "flex" : "none" }}
      onKeyDown={handleKeyDown}
    >
      <div class="find-row">
        <input
          ref={findInputRef}
          class="find-input"
          classList={{ "find-input-error": !!regexError() }}
          type="text"
          placeholder="Find"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <span class="find-count">
          {regexError()
            ? "Bad regex"
            : matches().length > 0
            ? `${currentIdx() + 1}/${matches().length}`
            : query()
            ? "No results"
            : ""}
        </span>
        <button
          class="find-btn"
          classList={{ "find-btn-active": caseSensitive() }}
          onClick={() => setCaseSensitive(!caseSensitive())}
          title="Case sensitive (Alt+C)"
        >
          Aa
        </button>
        <button
          class="find-btn"
          classList={{ "find-btn-active": useRegex() }}
          onClick={() => setUseRegex(!useRegex())}
          title="Regular expression (Alt+R)"
        >
          .*
        </button>
        <button class="find-btn" onClick={jumpPrev} title="Previous (Shift+Enter)">^</button>
        <button class="find-btn" onClick={jumpNext} title="Next (Enter)">v</button>
        <button
          class="find-btn"
          onClick={() => setShowReplace(!showReplace())}
          title="Toggle replace"
        >
          {showReplace() ? "-" : "+"}
        </button>
        <button class="find-btn find-close" onClick={props.onClose}>x</button>
      </div>
      <span class="find-result-status" role="status">{replaced()}</span>
      {showReplace() && (
        <div class="find-row">
          <input
            class="find-input"
            type="text"
            placeholder="Replace"
            value={replacement()}
            onInput={(e) => setReplacement(e.currentTarget.value)}
          />
          <button class="find-btn" onClick={replaceCurrent} title="Replace">1</button>
          <button class="find-btn" onClick={replaceAllMatches} title="Replace all">*</button>
        </div>
      )}
    </div>
  );
};

export default FindReplace;
