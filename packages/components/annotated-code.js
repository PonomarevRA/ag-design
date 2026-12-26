import { createCodeViewer } from "./code-viewer.js";
import { validateCodeSource } from "./code-viewer-model.js";
import { createButton } from "./primitives.js";
import { copyFor, indexed, item, recordId } from "./run-dom.js";

const en = {
  label: "Annotated code",
  notes: "Annotations",
  empty: "Choose an annotation",
  source: "Open source",
  lines: (from, to) => (from === to ? `Line ${from}` : `Lines ${from}–${to}`),
};
const ru = {
  label: "Код с пояснениями",
  notes: "Пояснения",
  empty: "Выберите пояснение",
  source: "Открыть исходник",
  lines: (from, to) =>
    from === to ? `Строка ${from}` : `Строки ${from}–${to}`,
};

/** Validate source and line ranges together before replacing either. */
function checkDocument(code, annotations) {
  validateCodeSource(code);
  const lineCount = code.split(/\r\n|\r|\n/).length;
  return indexed(annotations, 120, (note) => {
    const id = recordId(note?.id);
    const fromLine = note.fromLine,
      toLine = note.toLine ?? fromLine;
    if (
      !Number.isInteger(fromLine) ||
      !Number.isInteger(toLine) ||
      fromLine < 1 ||
      fromLine > toLine ||
      toLine > lineCount
    )
      throw new RangeError("Annotation must address existing 1-based lines");
    if (
      typeof note.text !== "string" ||
      !note.text.trim() ||
      note.text.length > 2000
    )
      throw new TypeError("Annotation text must be 1–2000 characters");
    return { id, fromLine, toLine, text: note.text };
  });
}

/** Compose literal line annotations with the shared read-only code surface and an opaque source reference. */
export function createAnnotatedCode({
  document = globalThis.document,
  code = "",
  annotations = [],
  selectedId,
  sourceRef,
  language = "text",
  filename,
  labels,
  onSelect,
  onSource,
} = {}) {
  let records = checkDocument(code, annotations);
  const copy = copyFor(document, en, ru, labels);
  const element = item(document, "section", "ag-annotated-code");
  element.setAttribute("aria-label", copy.label);
  const viewer = createCodeViewer({
    document,
    code,
    language,
    filename,
    wrap: true,
  });
  const layout = item(document, "div", "ag-annotated-code__layout");
  const panel = item(document, "div", "ag-annotated-code__panel");
  const field = item(document, "label", "ag-workflow-editor__field");
  const select = item(document, "select", "ag-engineering-input");
  const note = item(document, "p", "ag-annotated-code__note");
  const open = createButton({
    document,
    label: copy.source,
    variant: "quiet",
    onClick: () => {
      if (active === null || !onSource) return;
      const { fromLine, toLine } = records.get(active);
      onSource({ sourceRef, fromLine, toLine });
    },
  });
  field.append(item(document, "span", "", copy.notes), select);
  panel.append(field, note, open);
  layout.append(viewer.element, panel);
  element.append(layout);
  const abort = new document.defaultView.AbortController();
  let active = null,
    epoch = 0,
    disposed = false;

  /** Keep editor focus stable, and ignore stale highlights after replacement or disposal. */
  function selectNote(id, notify = false) {
    if (disposed || !records.has(id)) return false;
    const current = records.get(id);
    active = id;
    select.value = id;
    note.textContent = current.text;
    open.hidden = !onSource;
    const request = ++epoch;
    void viewer
      .whenIdle()
      .then(() => {
        if (!disposed && request === epoch)
          viewer.revealLines(current.fromLine, current.toLine);
      })
      .catch(() => {
        /* The viewer owns fallback and initialization feedback. */
      });
    if (notify) onSelect?.(id);
    return true;
  }

  /** Retain the selected note when it still belongs to the current document. */
  function render(id) {
    select.replaceChildren();
    for (const entry of records.values()) {
      const option = item(
        document,
        "option",
        "",
        copy.lines(entry.fromLine, entry.toLine),
      );
      option.value = entry.id;
      select.append(option);
    }
    select.disabled = !records.size;
    if (records.size)
      selectNote(records.has(id) ? id : records.keys().next().value);
    else {
      epoch++;
      active = null;
      note.textContent = copy.empty;
      open.hidden = true;
    }
  }

  /** Replace text and revision-bound annotations as one unit. */
  function setDocument(data) {
    if (disposed) return;
    const next = checkDocument(data.code, data.annotations ?? []);
    viewer.setCode(data.code);
    sourceRef = data.sourceRef;
    records = next;
    render(active);
  }

  /** Fence background editor work and release the annotated source. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    abort.abort();
    records.clear();
    viewer.dispose();
    sourceRef = undefined;
    onSelect = undefined;
    onSource = undefined;
    element.replaceChildren();
    element.remove();
  }

  select.addEventListener("change", () => selectNote(select.value, true), {
    signal: abort.signal,
  });
  render(selectedId);
  return {
    element,
    setDocument,
    select: selectNote,
    whenIdle: viewer.whenIdle,
    dispose,
    get selectedId() {
      return active;
    },
  };
}
