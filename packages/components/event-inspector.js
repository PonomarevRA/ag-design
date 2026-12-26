import { createButton } from "./primitives.js";
import { copyFor, item, recordId } from "./run-dom.js";

const en = {
  label: "Event details",
  empty: "Choose an event",
  close: "Close details",
  input: "Input",
  output: "Output",
  error: "Error",
  status: "Status",
  duration: "Duration",
  missing: "Unavailable",
  redacted: "Hidden",
  truncated: "Excerpt",
  source: "Open source",
};
const ru = {
  label: "Подробности события",
  empty: "Выберите событие",
  close: "Закрыть подробности",
  input: "Вход",
  output: "Выход",
  error: "Ошибка",
  status: "Статус",
  duration: "Длительность",
  missing: "Нет данных",
  redacted: "Скрыто",
  truncated: "Фрагмент",
  source: "Открыть источник",
};

/** Render one event and literal, host-sanitized excerpts. Source navigation is a callback. */
export function createEventInspector({
  document = globalThis.document,
  event = null,
  labels,
  onSource,
  onClose,
} = {}) {
  const copy = copyFor(document, en, ru, labels);
  const element = item(document, "section", "ag-event-inspector");
  element.setAttribute("aria-label", copy.label);
  const header = item(document, "header", "ag-engineering-header");
  const title = item(document, "h3", "");
  title.tabIndex = -1;
  const close = createButton({
    document,
    label: copy.close,
    variant: "quiet",
    icon: "close",
    iconOnly: true,
    onClick: () => onClose?.(),
  });
  close.hidden = !onClose;
  header.append(title, close);
  const content = item(document, "div", "ag-event-inspector__content");
  element.append(header, content);
  let disposed = false;
  const number = new Intl.NumberFormat(document.documentElement.lang || "ru");

  /** Respect explicit redaction before reading any excerpt text. */
  function payload(name, value) {
    const region = item(document, "details", "");
    region.append(item(document, "summary", "", name));
    if (!value || value.state === "missing")
      region.append(item(document, "p", "ag-engineering-muted", copy.missing));
    else if (value.state === "redacted")
      region.append(item(document, "p", "ag-engineering-muted", copy.redacted));
    else {
      const supplied = typeof value.text === "string" ? value.text : "";
      if (value.state === "truncated" || supplied.length > 16000)
        region.append(
          item(document, "p", "ag-engineering-muted", copy.truncated),
        );
      region.append(
        item(
          document,
          "pre",
          "ag-event-inspector__payload",
          supplied.slice(0, 16000),
        ),
      );
    }
    return region;
  }

  /** Replace only details; the surrounding panel and close control keep their identities. */
  function setEvent(next) {
    if (disposed) return;
    const id = next === null ? null : recordId(next?.id);
    title.textContent = next?.label || copy.label;
    content.replaceChildren();
    if (id === null) {
      content.append(item(document, "p", "ag-engineering-muted", copy.empty));
      return;
    }
    const summary = item(document, "dl", "ag-event-inspector__summary");
    const duration =
      Number.isFinite(next.durationMs) && next.durationMs >= 0
        ? `${number.format(next.durationMs)} ms`
        : copy.missing;
    summary.append(
      item(document, "dt", "", copy.status),
      item(document, "dd", "", next.status || copy.missing),
      item(document, "dt", "", copy.duration),
      item(document, "dd", "", duration),
    );
    content.append(
      summary,
      payload(copy.input, next.input),
      payload(copy.output, next.output),
    );
    if (next.error)
      content.append(
        item(
          document,
          "p",
          "ag-event-inspector__error",
          `${copy.error}: ${String(next.error).slice(0, 2000)}`,
        ),
      );
    if (next.source != null && onSource)
      content.append(
        createButton({
          document,
          label: copy.source,
          variant: "quiet",
          onClick: () => onSource?.(next.source, id),
        }),
      );
  }

  /** Remove the view and drop host callbacks. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    onSource = undefined;
    onClose = undefined;
    element.replaceChildren();
    element.remove();
  }

  setEvent(event);
  return { element, setEvent, focus: () => title.focus(), dispose };
}
