import { createCardConnections } from "./card-connections.js";
import { createStepPlayer } from "./step-player.js";
import { createEventInspector } from "./event-inspector.js";
import { createButton } from "./primitives.js";
import { copyFor, indexed, item, recordId } from "./run-dom.js";

let inspectorSequence = 0;

const en = {
  label: "Run",
  order: "Sequence",
  graph: "Graph",
  details: "Details",
  partial:
    "This is a partial run. Related events may be outside the captured range.",
  empty: "No recorded events",
};
const ru = {
  label: "Запуск",
  order: "Последовательность",
  graph: "Граф",
  details: "Подробности",
  partial:
    "Показан фрагмент запуска. Связанные события могут быть за пределами выборки.",
  empty: "Нет записанных событий",
};

/** Keep only renderable payload fields, and discard hidden excerpts before retaining a snapshot. */
function capturePayload(value) {
  if (!value || value.state === "missing" || value.state === "redacted")
    return value?.state ? { state: value.state } : undefined;
  if (
    !["available", "truncated"].includes(value.state) ||
    typeof value.text !== "string"
  )
    return { state: "missing" };
  return {
    state: value.text.length > 16000 ? "truncated" : value.state,
    text: value.text.slice(0, 16000),
  };
}

/** Validate an ordered run snapshot. A referenced but absent parent marks the boundary. */
function checkRun(data) {
  if (!data || typeof data !== "object")
    throw new TypeError("A run snapshot is required");
  const events = indexed(data.events, 200, (event) => {
    if (
      typeof event?.label !== "string" ||
      !event.label.trim() ||
      event.label.length > 300
    )
      throw new TypeError("A bounded event label is required");
    const id = recordId(event.id);
    const parentId = event.parentId == null ? null : recordId(event.parentId);
    if (id === parentId)
      throw new TypeError("An event cannot be its own parent");
    return {
      id,
      parentId,
      label: event.label,
      durationMs: event.durationMs,
      status:
        typeof event.status === "string"
          ? event.status.slice(0, 160)
          : undefined,
      error:
        typeof event.error === "string"
          ? event.error.slice(0, 2000)
          : undefined,
      input: capturePayload(event.input),
      output: capturePayload(event.output),
      source: event.source,
    };
  });
  const edges = [];
  let partial = data.partial === true;
  for (const event of events.values()) {
    if (event.parentId === null) continue;
    if (events.has(event.parentId))
      edges.push({ from: event.parentId, to: event.id });
    else partial = true;
  }
  return { events, edges, partial };
}

/** Show recorded events with selection shared between the player, sequence, graph and inspector. */
export function createRunView({
  document = globalThis.document,
  run = { events: [] },
  selectedEventId,
  labels,
  stepLabels,
  inspectorLabels,
  onSelect,
  onSource,
  allowPlayback = true,
} = {}) {
  let snapshot = checkRun(run);
  const copy = copyFor(document, en, ru, labels);
  const element = item(document, "section", "ag-run-view");
  element.setAttribute("aria-label", copy.label);
  const heading = item(document, "div", "ag-engineering-toolbar");
  const orderButton = createButton({
    document,
    label: copy.order,
    onClick: () => setView("sequence"),
  });
  const graphButton = createButton({
    document,
    label: copy.graph,
    onClick: () => setView("graph"),
  });
  const detailsButton = createButton({
    document,
    label: copy.details,
    variant: "quiet",
    onClick: () => {
      setDetails(inspector.element.hidden);
      if (!inspector.element.hidden) inspector.focus();
    },
  });
  heading.append(orderButton, graphButton, detailsButton);
  const layout = item(document, "div", "ag-run-view__layout");
  const body = item(document, "div", "ag-run-view__body");
  const sequence = item(document, "ol", "ag-run-view__sequence");
  const graph = item(document, "div", "ag-run-view__graph");
  const empty = item(document, "p", "ag-engineering-muted", copy.empty);
  const boundary = item(document, "p", "ag-engineering-muted", copy.partial);
  const player = createStepPlayer({
    document,
    labels: stepLabels,
    allowPlayback,
    onSelect: (id, origin) => select(id, origin),
  });
  const inspector = createEventInspector({
    document,
    labels: inspectorLabels,
    onSource,
    onClose: () => {
      setDetails(false);
      detailsButton.focus();
    },
  });
  let selected = null,
    view = "sequence",
    disposed = false,
    connections;
  let timelineButtons = new Map(),
    graphButtons = new Map();
  body.append(player.element, boundary, empty, sequence, graph);
  inspector.element.id = `ag-run-inspector-${++inspectorSequence}`;
  detailsButton.setAttribute("aria-controls", inspector.element.id);
  layout.append(body, inspector.element);
  element.append(heading, layout);

  /** Keep a panel selection and selected-step context available through disclosure. */
  function setDetails(show) {
    const open = Boolean(show && selected !== null);
    inspector.element.hidden = !open;
    detailsButton.setAttribute("aria-expanded", String(open));
  }

  /** Switch the projection without changing the selected event. */
  function setView(next) {
    if (disposed || !["sequence", "graph"].includes(next)) return;
    view = next;
    sequence.hidden = view !== "sequence" || snapshot.events.size === 0;
    graph.hidden = view !== "graph" || snapshot.events.size === 0;
    orderButton.setAttribute("aria-pressed", String(view === "sequence"));
    graphButton.setAttribute("aria-pressed", String(view === "graph"));
    if (view === "graph") connections?.update();
  }

  /** Apply one selection to mounted representations and optionally report a user intent. */
  function select(id, origin = null) {
    if (disposed || !snapshot.events.has(id)) return false;
    const previous = selected;
    for (const buttons of [timelineButtons, graphButtons]) {
      buttons.get(previous)?.setAttribute("aria-current", "false");
      buttons.get(id)?.setAttribute("aria-current", "step");
    }
    selected = id;
    player.select(id);
    if (id !== previous) inspector.setEvent(snapshot.events.get(id));
    if (origin && id !== previous) onSelect?.(id, origin);
    return id !== previous;
  }

  /** Keep source order and explicit parent links when projecting a replacement snapshot. */
  function render(nextSelection) {
    connections?.dispose();
    connections = null;
    sequence.replaceChildren();
    graph.replaceChildren();
    timelineButtons = new Map();
    graphButtons = new Map();
    const steps = [];
    for (const event of snapshot.events.values()) {
      const eventLabel = event.status
        ? `${event.label} · ${event.status}`
        : event.label;
      const row = item(document, "li", "");
      const entry = createButton({
        document,
        label: eventLabel,
        variant: "quiet",
        onClick: () => select(event.id, "sequence"),
      });
      const card = createButton({
        document,
        label: eventLabel,
        onClick: () => select(event.id, "graph"),
      });
      row.append(entry);
      sequence.append(row);
      graph.append(card);
      timelineButtons.set(event.id, entry);
      graphButtons.set(event.id, card);
      steps.push({ id: event.id, label: event.label });
    }
    if (snapshot.edges.length)
      connections = createCardConnections({
        container: graph,
        cards: graphButtons,
        edges: snapshot.edges,
        onSelect: (edge) => select(edge.to, "graph"),
      });
    boundary.hidden = !snapshot.partial;
    empty.hidden = steps.length > 0;
    player.element.hidden = steps.length === 0;
    detailsButton.disabled = steps.length === 0;
    const showDetails = !inspector.element.hidden;
    selected = null;
    player.setSteps(steps, nextSelection);
    const id = player.selectedId;
    if (id === null) inspector.setEvent(null);
    else select(id);
    setDetails(showDetails);
    setView(view);
  }

  /** Replace a validated run, retaining the selected ID and keyboard focus if present. */
  function setRun(next) {
    if (disposed) return;
    const replacement = checkRun(next);
    const focused = document.activeElement;
    const inProjection = sequence.contains(focused) || graph.contains(focused);
    const inInspector = inspector.element.contains(focused);
    snapshot = replacement;
    render(selected);
    if (inProjection)
      (
        (view === "graph" ? graphButtons : timelineButtons).get(selected) ??
        orderButton
      ).focus();
    if (inInspector && !inspector.element.hidden) inspector.focus();
  }

  /** Release child controls, plot geometry and stored snapshot data. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    connections?.dispose();
    player.dispose();
    inspector.dispose();
    timelineButtons.clear();
    graphButtons.clear();
    snapshot.events.clear();
    snapshot.edges.length = 0;
    onSelect = undefined;
    element.replaceChildren();
    element.remove();
  }

  render(selectedEventId);
  return {
    element,
    setRun,
    select,
    setView,
    dispose,
    get selectedEventId() {
      return selected;
    },
  };
}
