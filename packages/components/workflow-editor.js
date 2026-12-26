import { createBoardViewport } from "./board-viewport.js";
import { createCardConnections } from "./card-connections.js";
import { createRunView } from "./run-view.js";
import { createButton } from "./primitives.js";
import { bindTooltip } from "./tooltip.js";
import { copyFor, indexed, item, recordId } from "./run-dom.js";
import { checkWorkflow } from "./workflow-model.js";

const en = {
  label: "Workflow editor",
  board: "Workflow graph",
  step: "Block type",
  add: "Add step",
  branch: "Add branch",
  insert: "Insert in connection",
  branchLabel: "Connection label",
  rename: "Save label",
  remove: "Remove step",
  edge: "Connection",
  input: "Input from previous step",
  none: "None",
  test: "Test example",
  example: "Example",
  testing: "Testing…",
  tested: "Example finished",
  failed: "The example failed to run",
  invalid: "Invalid change",
  rejected: "Edited locally. The host did not accept the change.",
  empty: "Add a step to begin",
};
const ru = {
  label: "Редактор ветвлений",
  board: "Граф сценария",
  step: "Тип блока",
  add: "Добавить шаг",
  branch: "Добавить ветку",
  insert: "Вставить в связь",
  branchLabel: "Подпись связи",
  rename: "Сохранить подпись",
  remove: "Удалить шаг",
  edge: "Связь",
  input: "Вход из предыдущего шага",
  none: "Без привязки",
  test: "Проверить пример",
  example: "Пример",
  testing: "Проверяем…",
  tested: "Пример выполнен",
  failed: "Не удалось проверить пример",
  invalid: "Изменение не принято",
  rejected: "Правка внесена локально. Приложение её не приняло.",
  empty: "Добавьте первый шаг",
};

const viewData = (model) => ({ nodes: model.nodes, edges: model.edges });

/** Edit a bounded DAG and pass snapshots to an optional host-owned example simulator. */
export function createWorkflowEditor({
  document = globalThis.document,
  graph = { nodes: [], edges: [] },
  blockTypes = [],
  examples = [],
  labels,
  onChange,
  onTest,
} = {}) {
  const types = indexed(blockTypes, 32, (type) => {
    const id = recordId(type?.id);
    if (
      typeof type.label !== "string" ||
      !type.label.trim() ||
      type.label.length > 180
    )
      throw new TypeError("A block type needs a bounded label");
    const outputs = Array.from(
      indexed(type.outputs ?? [], 20, (id) => ({ id: recordId(id) })).keys(),
    );
    return { id, label: type.label, outputs };
  });
  const fixtures = indexed(examples, 12, (example) => {
    if (
      typeof example?.label !== "string" ||
      !example.label.trim() ||
      example.label.length > 180
    )
      throw new TypeError("An example needs a bounded label");
    return { id: recordId(example.id), label: example.label };
  });
  let model = checkWorkflow(graph, types);
  const copy = copyFor(document, en, ru, labels);
  const element = item(document, "section", "ag-workflow-editor");
  element.setAttribute("aria-label", copy.label);
  const toolbar = item(document, "div", "ag-workflow-editor__toolbar");
  const viewport = item(document, "div", "ag-workflow-editor__viewport");
  viewport.setAttribute("aria-label", copy.board);
  const scene = item(document, "div", "ag-workflow-editor__scene");
  const inspector = item(document, "div", "ag-workflow-editor__inspector");
  const details = item(document, "h3", "");
  const inspectorHeader = item(
    document,
    "div",
    "ag-workflow-editor__inspector-header",
  );
  const message = item(document, "p", "ag-engineering-muted");
  message.setAttribute("role", "status");
  const output = item(document, "div", "");
  viewport.append(scene);
  inspectorHeader.append(details);
  inspector.append(inspectorHeader);
  const layout = item(document, "div", "ag-run-view__layout");
  layout.append(viewport, inspector);
  element.append(toolbar, layout, message, output);
  const abort = new document.defaultView.AbortController();
  let connections,
    runView,
    pending,
    disposed = false,
    selected = null,
    serial = 0;
  let cards = new Map(),
    references = [];
  const board = createBoardViewport({ viewport, scene });
  const hints = [];

  /** A native select with an explicit label keeps each editing action keyboard accessible. */
  function choice(label) {
    const field = item(document, "label", "ag-workflow-editor__field");
    const select = item(document, "select", "ag-engineering-input");
    field.append(item(document, "span", "", label), select);
    return { field, select };
  }

  /** Replace options while keeping an available selected value. */
  function options(select, values, active = select.value) {
    select.replaceChildren();
    for (const { id, label } of values) {
      const option = item(document, "option", "", label);
      option.value = id;
      select.append(option);
    }
    if (values.some((option) => option.id === active)) select.value = active;
  }

  /** Keep visual icons separate from the literal accessible command name and focus hint. */
  function commandButton(label, icon, onClick, variant = "quiet") {
    const button = createButton({
      document,
      label,
      icon,
      iconOnly: true,
      variant,
      onClick,
    });
    hints.push(
      bindTooltip({ trigger: button, text: label, container: element }),
    );
    return button;
  }

  /** Put actions beside their own labelled field in DOM and keyboard order. */
  function appendCommand(field, ...buttons) {
    const command = item(document, "div", "ag-workflow-editor__command");
    const actions = item(document, "div", "ag-workflow-editor__actions");
    actions.append(...buttons);
    command.append(field, actions);
    toolbar.append(command);
    return command;
  }

  const { field: typeField, select: typeMenu } = choice(copy.step);
  options(typeMenu, Array.from(types.values()));
  const add = commandButton(copy.add, "plus", () => addStep(false), "primary");
  const branch = commandButton(copy.branch, "branch", () => addStep(true));
  appendCommand(typeField, add, branch);

  const { field: connectionField, select: edgeMenu } = choice(copy.edge);
  const insert = commandButton(copy.insert, "insert-node", insertStep);
  edgeMenu.addEventListener("change", syncEdgeLabel, { signal: abort.signal });
  appendCommand(connectionField, insert);

  const edgeLabel = item(document, "input", "ag-engineering-input");
  edgeLabel.type = "text";
  edgeLabel.maxLength = 120;
  const edgeField = item(document, "label", "ag-workflow-editor__field");
  edgeField.append(item(document, "span", "", copy.branchLabel), edgeLabel);
  const rename = commandButton(copy.rename, "check", renameEdge);
  appendCommand(edgeField, rename);

  const { field: exampleField, select: exampleMenu } = choice(copy.example);
  options(exampleMenu, Array.from(fixtures.values()));
  const test = commandButton(copy.test, "play", () => void runExample());
  const exampleCommand = appendCommand(exampleField, test);
  exampleCommand.hidden = !onTest || !fixtures.size;

  const { field: inputField, select: input } = choice(copy.input);
  input.addEventListener("change", assignInput, { signal: abort.signal });
  inspector.append(inputField);
  inspectorHeader.append(
    commandButton(copy.remove, "trash", removeStep, "danger"),
  );

  /** Allocate stable local IDs without overwriting supplied graph identities. */
  function makeId(prefix) {
    const taken = new Set(
      [...model.nodes, ...model.edges].map((record) => record.id),
    );
    let candidate;
    do candidate = `${prefix}-${++serial}`;
    while (taken.has(candidate));
    return candidate;
  }

  /** Discard any previously simulated or still-running example after the graph changes. */
  function clearResult() {
    pending?.abort();
    pending = null;
    runView?.dispose();
    runView = null;
    message.textContent = "";
    test.disabled = !model.nodes.length;
  }

  /** Validate the next design before publishing a detached snapshot to the host. */
  function commit(next, id = selected) {
    const replacement = checkWorkflow(next, types);
    model = replacement;
    selected = id;
    clearResult();
    render();
    try {
      onChange?.(structuredClone(viewData(model)));
    } catch {
      message.textContent = copy.rejected;
    }
  }

  /** Surface rejected graph changes while keeping the prior graph active. */
  function edit(action) {
    if (disposed) return;
    try {
      action();
    } catch (error) {
      message.textContent = `${copy.invalid}: ${error.message}`;
    }
  }

  /** Add an independent entry or an explicit child of the selected step. */
  function addStep(asBranch) {
    edit(() => {
      const node = { id: makeId("step"), kind: typeMenu.value };
      const edges = [...model.edges];
      if (asBranch && selected)
        edges.push({ id: makeId("link"), from: selected, to: node.id });
      commit({ nodes: [...model.nodes, node], edges }, node.id);
    });
  }

  /** Insert a step into an existing edge and clear a reference invalidated by that insertion. */
  function insertStep() {
    edit(() => {
      const edge = model.edges.find((entry) => entry.id === edgeMenu.value);
      if (!edge) return;
      const node = { id: makeId("step"), kind: typeMenu.value };
      const nodes = model.nodes.map((entry) =>
        entry.id === edge.to && entry.input?.nodeId === edge.from
          ? { ...entry, input: null }
          : entry,
      );
      nodes.splice(
        nodes.findIndex((entry) => entry.id === edge.to),
        0,
        node,
      );
      const edges = model.edges.map((entry) =>
        entry === edge ? { ...edge, to: node.id } : entry,
      );
      edges.push({ id: makeId("link"), from: node.id, to: edge.to });
      commit({ nodes, edges }, node.id);
    });
  }

  /** Update the selected edge label without rebuilding an otherwise unchanged graph. */
  function syncEdgeLabel() {
    const edge = model.edges.find((entry) => entry.id === edgeMenu.value);
    edgeLabel.disabled = rename.disabled = !edge;
    edgeLabel.value = edge?.label ?? "";
  }

  /** Store a literal branch label supplied by the operator. */
  function renameEdge() {
    edit(() => {
      const edge = model.edges.find((entry) => entry.id === edgeMenu.value);
      if (edge)
        commit({
          nodes: model.nodes,
          edges: model.edges.map((entry) =>
            entry === edge
              ? { ...entry, label: edgeLabel.value.trim() }
              : entry,
          ),
        });
    });
  }

  /** Remove incident edges and clear only the references invalidated by the removed step. */
  function removeStep() {
    edit(() => {
      const removed = selected;
      const nodes = model.nodes
        .filter((node) => node.id !== removed)
        .map((node) =>
          node.input?.nodeId === removed ? { ...node, input: null } : node,
        );
      const edges = model.edges.filter(
        (edge) => edge.from !== removed && edge.to !== removed,
      );
      commit({ nodes, edges }, null);
      (cards.get(selected) ?? add).focus();
    });
  }

  /** Save a selected upstream field as an ID reference, without evaluating its value. */
  function assignInput() {
    const reference = references[Number(input.value)] ?? null;
    const nodes = model.nodes.map((node) =>
      node.id === selected ? { ...node, input: reference } : node,
    );
    commit({ nodes, edges: model.edges });
    input.focus();
  }

  /** Bind the inspector to one node and show only its real predecessor outputs. */
  function select(id) {
    const node = model.nodes.find((entry) => entry.id === id);
    if (disposed || !node) return false;
    cards.get(selected)?.removeAttribute("aria-current");
    selected = id;
    cards.get(id)?.setAttribute("aria-current", "true");
    details.textContent = types.get(node.kind).label;
    references = [null];
    const fields = [{ id: "0", label: copy.none }];
    let active = "0";
    for (const parentId of model.incoming.get(id)) {
      const parent = model.nodes.find((entry) => entry.id === parentId);
      const block = types.get(parent.kind);
      for (const field of block.outputs) {
        const key = String(references.length);
        references.push({ nodeId: parentId, field });
        fields.push({
          id: key,
          label: `${block.label} · ${parentId} · ${field}`,
        });
        if (node.input?.nodeId === parentId && node.input.field === field)
          active = key;
      }
    }
    options(input, fields, active);
    input.disabled = fields.length === 1;
    branch.disabled = !types.size;
    return true;
  }

  /** Connect an in-graph label to the same edge selection as the editing toolbar. */
  function selectEdge(edge) {
    edgeMenu.value = edge.id;
    syncEdgeLabel();
    select(edge.to);
  }

  /** Add branch labels above their destination ports, in the same reading order as the cards. */
  function renderStops() {
    const edgesByTarget = new Map();
    for (const edge of model.edges) {
      if (!edge.label) continue;
      if (!edgesByTarget.has(edge.to)) edgesByTarget.set(edge.to, []);
      edgesByTarget.get(edge.to).push(edge);
    }
    for (const level of model.levels) {
      const row = item(document, "div", "ag-workflow-editor__row");
      for (const node of level) {
        const stop = item(document, "div", "ag-workflow-editor__stop");
        for (const edge of edgesByTarget.get(node.id) ?? []) {
          const route = createButton({
            document,
            label: edge.label,
            variant: "quiet",
            onClick: () => selectEdge(edge),
          });
          route.classList.add("ag-workflow-editor__edge");
          route.dataset.workflowEdge = edge.id;
          route.setAttribute(
            "aria-label",
            `${edge.label} · ${edge.from} → ${edge.to}`,
          );
          stop.append(route);
        }
        const card = createButton({
          document,
          label: `${types.get(node.kind).label} · ${node.id}`,
          onClick: () => select(node.id),
        });
        card.dataset.workflowNode = node.id;
        stop.append(card);
        row.append(stop);
        cards.set(node.id, card);
      }
      scene.append(row);
    }
  }

  /** Refresh view geometry and keep camera ownership in the shared board. */
  function render() {
    connections?.dispose();
    connections = null;
    const focusId = document.activeElement?.dataset?.workflowNode;
    const focusEdge = document.activeElement?.dataset?.workflowEdge;
    scene.replaceChildren();
    cards = new Map();
    renderStops();
    if (model.edges.length)
      connections = createCardConnections({
        container: scene,
        cards,
        edges: model.edges,
        routing: "downward",
        showList: false,
      });
    options(
      edgeMenu,
      model.edges.map((edge) => ({
        id: edge.id,
        label: `${edge.from} → ${edge.to}${edge.label ? ` · ${edge.label}` : ""}`,
      })),
    );
    syncEdgeLabel();
    insert.disabled = !model.edges.length || !types.size;
    add.disabled = !types.size;
    const first = model.nodes[0];
    inspector.hidden = !first;
    branch.disabled = !first || !types.size;
    if (first) select(cards.has(selected) ? selected : first.id);
    else scene.append(item(document, "p", "ag-engineering-muted", copy.empty));
    if (focusId) cards.get(focusId)?.focus();
    if (focusEdge) {
      const labels = scene.querySelectorAll("[data-workflow-edge]");
      for (const label of labels) {
        if (label.dataset.workflowEdge === focusEdge) label.focus();
      }
    }
  }

  /** Only explicit Test actions invoke the host. Late or cancelled results are ignored. */
  async function runExample() {
    if (
      disposed ||
      !onTest ||
      !fixtures.has(exampleMenu.value) ||
      !model.nodes.length
    )
      return;
    clearResult();
    const job = new document.defaultView.AbortController();
    pending = job;
    message.textContent = copy.testing;
    test.disabled = true;
    try {
      const run = await onTest({
        exampleId: exampleMenu.value,
        graph: structuredClone(viewData(model)),
        signal: job.signal,
      });
      if (pending !== job) return;
      runView = createRunView({ document, run });
      output.append(runView.element);
      message.textContent = copy.tested;
    } catch {
      if (pending === job) message.textContent = copy.failed;
    } finally {
      if (pending === job) {
        pending = null;
        test.disabled = false;
      }
    }
  }

  /** Replace a host graph silently and keep the current node when its identity survives. */
  function setGraph(next) {
    if (disposed) return;
    const replacement = checkWorkflow(next, types);
    model = replacement;
    clearResult();
    render();
  }

  /** Cancel testing and dispose every mounted child before removing the editor. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearResult();
    abort.abort();
    connections?.dispose();
    for (const hint of hints) hint.dispose();
    board.dispose();
    cards.clear();
    onChange = undefined;
    onTest = undefined;
    element.replaceChildren();
    element.remove();
  }

  clearResult();
  render();
  return {
    element,
    select,
    setGraph,
    dispose,
    get graph() {
      return structuredClone(viewData(model));
    },
  };
}
