// Inject only into a disposable build whose identifier contains ".parity-smoke".
// Sends exactly ONE real print job: Printer-check.md, one Letter page, to the
// system default printer (or two copies of pages 2–3 with --range-copies), through the app's own print dialog. Whether the job
// reached the printer is read from CUPS outside the app; the paper is checked by hand.
void (async () => {
  const checks = [], jobs = [];
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const wait = async (fn, label, seconds = 30) => {
    for (let i = 0; i < seconds * 20; i++) { const value = await fn(); if (value) return value; await delay(50); }
    throw Error(`Timed out: ${label}`);
  };
  const assert = (ok, label) => { if (!ok) throw Error(label); checks.push(label); };
  const original = window.__TAURI_INTERNALS__.invoke;
  const ipc = (command, args = {}) => original(command, args);
  const notes = await ipc('initialize_notes_workspace');
  if (!notes.root.includes('/com.lukehightower.buster.parity-smoke')) throw Error('Requires isolated test storage');
  // The disposable JS bundle routes invoke through this hook; production assets never contain it.
  window.__PRINT_SMOKE_INVOKE__ = (command, args, options) => {
    if (command === 'print_document') {
      if (jobs.length) return Promise.reject('The printer check sends only one job');
      jobs.push(args.request);
    }
    return original(command, args, options);
  };
  const reportPath = `${notes.root}/native-macos-printer-smoke-result.json`;
  async function report(result) {
    try { await ipc('create_file', { path: reportPath }); } catch { /* Existing report. */ }
    await ipc('write_file', { path: reportPath, content: JSON.stringify(result, null, 2) });
  }
  const dialog = () => document.querySelector('.print-dialog');
  const control = label => dialog()?.querySelector(`[aria-label="${label}"]`);
  const editor = () => document.querySelector('.tab-content.is-active .block-prose');
  const activeTabName = () => document.getElementById(`tab-${document.querySelector('.tab-content.is-active [data-tab-panel-id]')?.dataset.tabPanelId}`)?.textContent ?? '';
  const bar = () => document.querySelector('[role="dialog"][aria-label="Command bar"]');
  const key = (target, name, code, modifiers = {}) => {
    for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { key: name, code, ...modifiers, bubbles: true, cancelable: true }));
  };
  let destination = '';
  try {
    await wait(() => document.querySelector('.footer-nav'), 'workspace initialization');
    assert(navigator.platform.startsWith('Mac'), 'Running in native macOS WebKit');
    [...document.querySelectorAll('.footer-nav button')].find(b => b.textContent === 'New Note').click();
    await wait(editor, 'scratch note');
    [...document.querySelectorAll('.editor-toolbar button')].find(b => b.getAttribute('aria-label') === 'Command bar').click();
    const field = await wait(() => bar()?.querySelector('input'), 'command bar');
    field.value = '/note open Printer-check.md';
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    bar().querySelector('form').requestSubmit();
    await wait(() => !bar() && activeTabName() === 'Printer-check.md' && editor()?.textContent.includes('PRINT END MARKER'), 'Printer-check.md open');
    assert(true, 'Printer-check.md is open');

    // Native WebKit keyboard and focus acceptance before any printer submission.
    const items=[...document.querySelectorAll('[role="treeitem"]')];
    assert(items.length>0,'Native file tree exposes named items');
    items[0].focus();key(items[0],'End','End');assert(document.activeElement===items.at(-1),'End moves to the final file tree item');
    key(items.at(-1),'Home','Home');assert(document.activeElement===items[0],'Home returns to the first file tree item');
    key(items[0],'F2','F2');const rename=await wait(()=>document.activeElement?.matches('.tree-rename-input')&&document.activeElement,'keyboard rename');
    assert(!!rename.getAttribute('aria-label'),'Rename field has a contextual accessible name');
    key(rename,'Escape','Escape');await delay(50);assert(document.activeElement===items[0],'Cancelling rename restores tree focus');
    key(items[0],'F10','F10',{shiftKey:true});await wait(()=>document.querySelector('[role="menu"]'),'keyboard context menu');
    key(document.activeElement,'Escape','Escape');await delay(50);assert(!document.querySelector('[role="menu"]')&&document.activeElement===items[0],'Escape closes only the menu and restores focus');
    const footerButton=label=>[...document.querySelectorAll('.footer-nav button')].find(b=>b.textContent===label);
    footerButton('Settings').click();await delay(50);
    assert(!!document.querySelector('[aria-label="Increase Interface Size"]')&&!!document.querySelector('[aria-label="Decrease Text Size"]'),'Settings size controls have complete accessible names');
    assert([...document.querySelectorAll('.settings-motion-btns button')].every(b=>b.hasAttribute('aria-pressed')),'Motion controls expose pressed state');
    const help=footerButton('Help');help.focus();help.click();await wait(()=>document.querySelector('.help-dialog'),'guide dialog');
    await delay(50);assert(document.querySelector('.help-dialog').contains(document.activeElement),'Guide receives keyboard focus');
    key(document.activeElement,'Escape','Escape');await delay(50);assert(!document.querySelector('.help-dialog')&&document.activeElement===help,'Guide restores focus to its opener');
    [...document.querySelectorAll('[role="tab"]')].find(t=>t.textContent==='Printer-check.md').click();await wait(()=>activeTabName()==='Printer-check.md','return to test note');

    key(document.querySelector('.ide-container'), 'p', 'KeyP', { metaKey: true });
    await wait(() => dialog() && !dialog().querySelector('fieldset').disabled && !dialog().textContent.includes('Finding printers'), 'print options ready');
    const choices = [...control('Print destination').options].map(o => ({ value: o.value, text: o.textContent }));
    const preferred = choices.find(o => o.value.startsWith('printer:') && o.text.endsWith('(default)') && !/fax/i.test(o.text));
    assert(!!preferred, `The default printer is listed (${choices.map(o => o.text).join(', ')})`);
    destination = preferred.text;
    control('Print destination').value = preferred.value;
    control('Print destination').dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => control('Print sides'), 'printer options');
    const setOption=(label,value,type='change')=>{control(label).value=String(value);control(label).dispatchEvent(new Event(type,{bubbles:true}));};
    setOption('Paper size','letter');setOption('Orientation','portrait');setOption('Pages','all');setOption('Copies',1,'input');setOption('Print sides','one-sided');
    await wait(() => !dialog().querySelector('button[type="submit"]').disabled, 'native preview ready', 60);
    if (window.__SMOKE_RANGE_COPIES__) {
      const change=(label,value,type='change')=>{control(label).value=String(value);control(label).dispatchEvent(new Event(type,{bubbles:true}));};
      change('Copies',2,'input');change('Pages','range');change('First page',2,'input');change('Last page',3,'input');
      assert(Number(control('Last page').max)>=3,'Captured preview has at least three pages');
      assert([...control('Print sides').options].filter(o=>o.value!=='one-sided').every(o=>o.disabled),'Unsupported automatic duplex is disabled on this printer');
    }
    const submit = dialog().querySelector('button[type="submit"]');
    assert(submit.textContent === 'Print', 'The confirm button says Print');
    submit.click();
    await wait(() => !dialog() || dialog().querySelector('[role="alert"]'), 'job handed to macOS', 60);
    assert(!dialog(), `macOS accepted the job (${dialog()?.querySelector('[role="alert"]')?.textContent ?? ''})`);
    const job = jobs[0];
    if(window.__SMOKE_RANGE_COPIES__)assert(job.options.copies===2&&job.options.firstPage===2&&job.options.lastPage===3&&job.previewId,'Two copies of pages 2–3 use the prepared preview');
    assert(jobs.length === 1 && job.options.destination === 'printer', 'Exactly one printer job was sent');
    assert(job.html.includes('PRINT END MARKER') && job.html.includes('déjà vu'), 'The job holds the whole note');
    assert(!/New Note|Command bar|Print current document/.test(job.html), 'The job holds no app controls');
    await report({ ok: true, checks, destination, job: { title: job.title, options: job.options, htmlLength: job.html.length } });
    // Leave this isolated test window open for native accessibility inspection.
  } catch (error) {
    await report({ ok: false, checks, destination, error: String(error), stack: error.stack, jobs: jobs.map(job => job.options), dialog: dialog()?.outerHTML?.slice(0, 2000) });
  }
})();
