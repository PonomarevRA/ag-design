import { createProgress } from "./progress.js";
import { copyFor, indexed, item, recordId } from "./run-dom.js";

const en = {
  label: "Usage and quota",
  measured: "Measured usage",
  estimate: "Estimated cost",
  quota: "Quota remaining",
  reset: "Reset",
  updated: "Updated",
  unknown: "Unavailable",
};
const ru = {
  label: "Расход и квота",
  measured: "Измеренный расход",
  estimate: "Оценка стоимости",
  quota: "Остаток квоты",
  reset: "Сброс",
  updated: "Обновлено",
  unknown: "Нет данных",
};

/** Keep reported amounts numeric and nonnegative, with a unit given by the host. */
function amount(value) {
  if (value == null) return null;
  if (
    !Number.isFinite(value.value) ||
    value.value < 0 ||
    typeof value.unit !== "string" ||
    !value.unit.trim() ||
    value.unit.length > 40
  )
    throw new TypeError(
      "An amount needs a nonnegative number and a short unit",
    );
  return { value: value.value, unit: value.unit };
}

/** Render provider-reported usage, an optional cost estimate and independent quota windows. */
export function createUsageQuota({
  document = globalThis.document,
  data = {},
  labels,
  formatTime,
} = {}) {
  const copy = copyFor(document, en, ru, labels);
  const language = document.documentElement.lang || "ru";
  const number = new Intl.NumberFormat(language, {
    maximumSignificantDigits: 21,
  });
  const format =
    formatTime ??
    ((time) =>
      new Intl.DateTimeFormat(language, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(time));
  const element = item(document, "section", "ag-usage-quota");
  element.setAttribute("aria-label", copy.label);
  const metrics = item(document, "dl", "ag-usage-quota__metrics");
  const measured = item(document, "dd", "");
  const estimate = item(document, "dd", "");
  metrics.append(
    item(document, "dt", "", copy.measured),
    measured,
    item(document, "dt", "", copy.estimate),
    estimate,
  );
  const windows = item(document, "div", "ag-usage-quota__windows");
  const updated = item(document, "p", "ag-engineering-muted");
  element.append(metrics, windows, updated);
  let progress = [],
    disposed = false;

  /** Display zero explicitly and preserve the unit instead of guessing conversions. */
  function display(value) {
    return value === null
      ? copy.unknown
      : `${number.format(value.value)} ${value.unit}`;
  }

  /** Validate everything before replacing a quota window, including zero remaining. */
  function update(next = {}) {
    if (disposed) return;
    const usage = amount(next.measured);
    const cost = amount(next.estimated);
    const records = indexed(next.windows ?? [], 12, (window) => {
      const id = recordId(window?.id);
      if (
        typeof window.label !== "string" ||
        !window.label.trim() ||
        window.label.length > 180
      )
        throw new TypeError("Each quota window requires a bounded label");
      const remaining = amount(window.remaining);
      const total = amount(window.total);
      if (
        remaining &&
        total &&
        (remaining.unit !== total.unit || remaining.value > total.value)
      )
        throw new RangeError(
          "Remaining and total quota must share units and bounds",
        );
      return {
        id,
        label: window.label,
        remaining,
        total,
        resetAt: window.resetAt,
      };
    });
    const rows = document.createDocumentFragment();
    const charts = [];
    for (const window of records.values()) {
      const row = item(document, "section", "ag-usage-quota__window");
      const detail = `${copy.quota} · ${display(window.remaining)}`;
      if (
        window.remaining &&
        window.total?.value > 0 &&
        window.total.value <= Number.MAX_SAFE_INTEGER
      ) {
        const chart = createProgress({
          document,
          label: window.label,
          value: window.remaining.value,
          max: window.total.value,
          description: detail,
        });
        charts.push(chart);
        row.append(chart.element);
      } else {
        row.append(
          item(document, "h3", "", window.label),
          item(document, "p", "", detail),
        );
      }
      if (
        Number.isFinite(window.resetAt) &&
        Math.abs(window.resetAt) <= 8.64e15
      )
        row.append(
          item(
            document,
            "p",
            "ag-engineering-muted",
            `${copy.reset} · ${format(window.resetAt)}`,
          ),
        );
      rows.append(row);
    }
    const refreshed =
      Number.isFinite(next.updatedAt) && Math.abs(next.updatedAt) <= 8.64e15
        ? `${copy.updated} · ${format(next.updatedAt)}`
        : "";
    for (const chart of progress) chart.dispose();
    progress = charts;
    measured.textContent = display(usage);
    estimate.textContent = display(cost);
    windows.replaceChildren(rows);
    updated.textContent = refreshed;
    updated.hidden = !refreshed;
  }

  /** Dispose the native progress controls and prevent late updates. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const chart of progress) chart.dispose();
    progress = [];
    element.replaceChildren();
    element.remove();
  }

  update(data);
  return { element, update, dispose };
}
