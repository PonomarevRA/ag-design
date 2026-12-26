import {
  createActivityCalendar,
  createAnnotatedCode,
  createButton,
  createEventInspector,
  createRunView,
  createStepPlayer,
  createTimeRange,
  createUsageQuota,
  createWorkflowEditor,
} from "./vendor/ag-design/index.js";

export const engineeringSampleIds = new Set([
  "step-player",
  "run-view",
  "event-inspector",
  "activity-calendar",
  "annotated-code",
  "usage-quota",
  "time-range",
  "workflow-editor",
]);

const events = [
  {
    id: "accept",
    label: "Принять запрос",
    status: "Готово",
    durationMs: 12,
    input: { state: "available", text: '{"item":"demo-42"}' },
  },
  {
    id: "validate",
    parentId: "accept",
    label: "Проверить данные",
    status: "Готово",
    durationMs: 28,
    output: { state: "redacted" },
  },
  {
    id: "save",
    parentId: "validate",
    label: "Сохранить результат",
    status: "Ошибка",
    durationMs: 1200,
    error: "Хранилище не ответило вовремя",
    output: { state: "truncated", text: '{"attempt":1}' },
    source: { id: "demo-log-42" },
  },
];
const code =
  "function total(items) {\n  const values = items.map(item => item.amount);\n  return values.reduce((sum, value) => sum + value, 0);\n}";
const annotations = [
  {
    id: "values",
    fromLine: 2,
    text: "Из каждой записи берём сумму. Входные записи сохраняются.",
  },
  {
    id: "total",
    fromLine: 3,
    text: "Пустой список возвращает 0 благодаря начальному значению.",
  },
];
const blockTypes = [
  { id: "input", label: "Получить заказ", outputs: ["amount", "email"] },
  { id: "check", label: "Проверить заказ", outputs: ["valid"] },
  { id: "record", label: "Записать результат", outputs: ["recordId"] },
  { id: "review", label: "Уточнить данные", outputs: ["reason"] },
];
const initialGraph = {
  nodes: [
    { id: "input", kind: "input" },
    { id: "check", kind: "check", input: { nodeId: "input", field: "amount" } },
    { id: "record", kind: "record" },
    { id: "review", kind: "review" },
  ],
  edges: [
    { id: "first", from: "input", to: "check" },
    { id: "accepted", from: "check", to: "record", label: "Полный заказ" },
    { id: "missing", from: "check", to: "review", label: "Неполный заказ" },
  ],
};
const examples = [
  { id: "accepted", label: "Полный заказ" },
  { id: "missing", label: "Неполный заказ" },
];

/** Pass one of two fixed local fixtures through the graph and return the recorded branch. */
function simulateExample({ exampleId, graph }) {
  const blockNames = new Map(
    blockTypes.map((block) => [block.id, block.label]),
  );
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const visited = new Set();
  const recorded = [];
  const parentIds = new Set(graph.edges.map((edge) => edge.to));
  const queue = graph.nodes
    .filter((node) => !parentIds.has(node.id))
    .map((node) => ({ id: node.id }));
  for (const step of queue) {
    if (visited.has(step.id)) continue;
    visited.add(step.id);
    const node = nodes.get(step.id);
    const incomplete = node.kind === "check" && exampleId === "missing";
    recorded.push({
      id: node.id,
      parentId: step.parentId,
      label: blockNames.get(node.kind),
      status: incomplete ? "Требуется уточнение" : "Готово",
      input: node.input
        ? { state: "available", text: JSON.stringify(node.input) }
        : undefined,
    });
    for (const edge of graph.edges) {
      if (edge.from !== step.id) continue;
      if (edge.id === "accepted" && exampleId !== "accepted") continue;
      if (edge.id === "missing" && exampleId !== "missing") continue;
      queue.push({ id: edge.to, parentId: step.id });
    }
  }
  return { events: recorded };
}

/** Mount real factories and expose one interaction to the catalog lifecycle runner. */
export function buildEngineeringSample(id) {
  let control;
  let interact;
  if (id === "step-player") {
    control = createStepPlayer({ steps: events, allowPlayback: true });
    interact = () => control.select("validate");
  } else if (id === "run-view") {
    return runSample();
  } else if (id === "event-inspector") {
    const selection = document.createElement("p");
    selection.setAttribute("role", "status");
    control = createEventInspector({
      event: events[2],
      onSource: (source) => {
        selection.textContent = source.id;
      },
    });
    control.element.append(selection);
    interact = () => control.setEvent(events[1]);
  } else if (id === "activity-calendar") {
    const days = Array.from({ length: 42 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 9, index + 1)).toISOString().slice(0, 10),
      count: index % 9 === 0 ? null : index % 12,
    }));
    control = createActivityCalendar({
      days,
      timeZone: "Europe/Moscow",
      selectedDate: days[13].date,
    });
    interact = () => control.select(days[17].date);
  } else if (id === "annotated-code") {
    control = createAnnotatedCode({
      code,
      annotations,
      language: "javascript",
      filename: "total.js",
    });
    interact = () => control.select("total");
  } else if (id === "usage-quota") {
    control = createUsageQuota({ data: quota(1840) });
    interact = () => control.update(quota(1950));
  } else if (id === "time-range") {
    control = createTimeRange({
      bounds: [0, 120000],
      value: [12000, 47000],
      position: 18000,
      stepMs: 500,
      formatTime: (ms) => `${(ms / 1000).toFixed(1)} с`,
    });
    interact = () => control.update({ value: [14000, 42000], position: 24000 });
  } else {
    control = createWorkflowEditor({
      graph: initialGraph,
      blockTypes,
      examples,
      onTest: simulateExample,
    });
    interact = () => control.select("check");
  }
  return {
    element: control.element,
    interact,
    whenIdle: control.whenIdle,
    dispose: control.dispose,
  };
}

/** Assemble the catalog preview with selectable successful, failed and incomplete captures. */
function runSample() {
  const element = document.createElement("div");
  const toolbar = document.createElement("div");
  toolbar.className = "ag-engineering-toolbar";
  const source = document.createElement("p");
  source.setAttribute("role", "status");
  const control = createRunView({
    run: { events },
    selectedEventId: "save",
    onSource: (record) => {
      source.textContent = record.id;
    },
  });
  const success = events.map((event) => ({
    ...event,
    status: "Готово",
    error: undefined,
  }));
  const scenarios = [
    { label: "С ошибкой", run: { events } },
    { label: "Успешный", run: { events: success } },
    { label: "Неполный", run: { events: events.slice(1), partial: true } },
  ];
  for (const scenario of scenarios)
    toolbar.append(
      createButton({
        label: scenario.label,
        variant: "quiet",
        onClick: () => {
          source.textContent = "";
          control.setRun(scenario.run);
        },
      }),
    );
  element.append(toolbar, control.element, source);
  return {
    element,
    interact: () => {
      control.setView("graph");
      control.select("validate");
    },
    dispose: () => {
      control.dispose();
      element.remove();
    },
  };
}

/** Build a fixed example with independent units and static evidence timestamps. */
function quota(usage) {
  return {
    measured: { value: usage, unit: "токенов" },
    estimated: { value: 0.028, unit: "USD" },
    updatedAt: 1795604400000,
    windows: [
      {
        id: "daily",
        label: "Суточное окно",
        remaining: { value: 8100, unit: "токенов" },
        total: { value: 10000, unit: "токенов" },
        resetAt: 1795651200000,
      },
      { id: "monthly", label: "Месячная квота", remaining: null },
    ],
  };
}
