import { createButton } from "./primitives.js";
import { copyFor, indexed, item, recordId } from "./run-dom.js";

const en = {
  list: "Records",
  map: "Map",
  details: "Details",
  empty: "No records",
};
const ru = {
  list: "Записи",
  map: "Карта",
  details: "Подробности",
  empty: "Нет записей",
};

/** Keep a single selection across the list, a host map adapter and a host inspector. */
export function createLinkedMapWorkspace({
  document = globalThis.document,
  items = [],
  selectedId,
  labels,
  mountMap,
  mountDetails,
  onSelect,
}) {
  const copy = copyFor(document, en, ru, labels);
  let disposed = false;
  let records = readRecords(items);
  let current = records.has(selectedId)
    ? selectedId
    : (records.keys().next().value ?? null);
  const buttons = new Map();
  const element = item(document, "div", "ag-linked-map");
  const layout = item(document, "div", "ag-linked-map__layout");

  const list = item(document, "ul", "ag-linked-map__list");
  const empty = item(document, "p", "ag-linked-map__empty", copy.empty);
  empty.tabIndex = -1;
  const listRegion = region(copy.list);
  listRegion.append(list, empty);
  const mapRegion = region(copy.map);
  const detailRegion = region(copy.details);
  layout.append(listRegion, mapRegion, detailRegion);
  element.append(layout);

  const events = new (
    document.defaultView?.AbortController ?? AbortController
  )();
  let map, details;
  try {
    map = mountMap({
      document,
      signal: events.signal,
      select: (id) => select(id, "map"),
    });
    details = mountDetails({ document, signal: events.signal });
    mapRegion.append(map.element);
    detailRegion.append(details.element);
    renderList();
    renderSelection();
  } catch (error) {
    dispose();
    throw error;
  }

  /** Give each part a visible heading and a matching accessible region name. */
  function region(label) {
    const section = item(document, "section", "ag-linked-map__region");
    section.setAttribute("aria-label", label);
    section.append(item(document, "h3", "ag-linked-map__heading", label));
    return section;
  }

  /** Validate the replacement before changing the current selection or DOM. */
  function readRecords(rows) {
    return indexed(rows, 1000, (row) => {
      if (typeof row.label !== "string" || !row.label.trim())
        throw new TypeError("Record label is required");
      return { ...row, id: recordId(row.id) };
    });
  }

  /** Keep focus on the corresponding record when the host refreshes or filters the list. */
  function renderList() {
    const focused = list.contains(document.activeElement)
      ? document.activeElement.dataset.recordId
      : null;
    const rows = [];
    buttons.clear();
    for (const record of records.values()) {
      const button = createButton({
        document,
        label: record.label,
        variant: "quiet",
        density: "compact",
        onClick: () => {
          if (buttons.get(record.id) === button) select(record.id, "list");
        },
      });
      button.dataset.recordId = record.id;
      buttons.set(record.id, button);
      const row = item(document, "li");
      row.append(button);
      rows.push(row);
    }
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
    empty.hidden = !!rows.length;
    return focused;
  }

  /** Both adapters receive the same snapshot and own their internal view state. */
  function renderSelection() {
    for (const [id, button] of buttons) {
      if (id === current) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    const selected = records.get(current) ?? null;
    const snapshot = {
      items: [...records.values()],
      selectedId: current,
      selected,
    };
    map.update(snapshot);
    details.update(snapshot);
  }

  /** Selecting the current or an unknown record leaves the views and callbacks alone. */
  function select(id, origin = "api") {
    if (disposed || !details || id === current || !records.has(id))
      return false;
    current = id;
    renderSelection();
    onSelect?.({ id: current, origin });
    return true;
  }

  /** Reconcile selection and focus against the host’s latest list. */
  function setItems(rows) {
    if (disposed) return;
    records = readRecords(rows);
    const previous = current;
    if (!records.has(current)) current = records.keys().next().value ?? null;
    const focused = renderList();
    renderSelection();
    if (focused)
      (buttons.get(focused) ?? buttons.get(current) ?? empty).focus();
    if (current !== previous) onSelect?.({ id: current, origin: "data" });
  }

  /** Revoke adapter callbacks and release both views even if one cleanup fails. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    events.abort();
    try {
      map?.dispose?.();
    } finally {
      try {
        details?.dispose?.();
      } finally {
        buttons.clear();
        element.replaceChildren();
      }
    }
  }

  return {
    element,
    select: (id) => select(id),
    setItems,
    dispose,
    get selectedId() {
      return current;
    },
  };
}
