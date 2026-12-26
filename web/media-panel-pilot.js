import { createCodeDisclosure } from "./code-disclosure.js";
import { h } from "./dom.js";
import {
  createSegmentedChoice,
  createStatus,
  createWindowToolbar,
} from "./vendor/ag-design/index.js";

const mediaPanel = {
  title: "Анализ видео", identity: "AG Media",
  item: "Интервью.mp4", task: "Распознавание речи", completed: "Этап завершён",
  commands: [
    { id: "retry", label: "Повторить этап" },
    { id: "play", label: "Воспроизвести", icon: "play" },
    { id: "refresh", label: "Обновить", icon: "refresh" },
    { id: "expand", label: "Развернуть", icon: "expand" },
    { id: "copy", label: "Скопировать", icon: "copy" },
    { id: "report", label: "Открыть отчёт", icon: "analysis-report" },
    { id: "download", label: "Скачать", icon: "arrow-down" },
  ],
};
const queuePanel = {
  title: "Очередь задач", identity: "Тестовый проект",
  item: "Задача 17", task: "Обработка отчёта", completed: "Обработка завершена",
  commands: [
    { id: "retry", label: "Повторить задачу" },
    { id: "refresh", label: "Обновить очередь", icon: "refresh" },
    { id: "report", label: "Открыть результат", icon: "analysis-report" },
    { id: "copy", label: "Скопировать номер", icon: "copy" },
  ],
};
const states = [
  { value: "normal", label: "Обычное" },
  { value: "blocked", label: "Недоступно" },
  { value: "compact", label: "Узкая панель" },
];

/** Derive layout and availability from a fixed local preset, variant ID and preview state. */
function toolbarOptions(preset, variantId, state) {
  const actions = preset.commands.map((command) => {
    const action = { id: command.id, label: command.label };
    if (variantId !== "a" && command.icon) {
      action.icon = command.icon;
      action.iconSource = "catalog";
      action.iconOnly = variantId === "b";
    }
    if (state === "blocked" && action.id === "retry") action.disabled = true;
    return action;
  });
  let visibleActionCount = actions.length;
  if (state === "compact" || variantId === "c") visibleActionCount = 1;
  return {
    title: preset.title,
    identity: preset.identity,
    visibleActionCount,
    overflowLabel: "Ещё действия",
    actions,
  };
}

/** Present the same toolbar options as the live example without embedding generated code as HTML. */
function codeExample({ actions, ...settings }) {
  const lines = [
    "// Локальный модуль обновлённого ag-design.",
    "// В проекте используйте сборку @ag-design/components с visibleActionCount.",
    'import { createWindowToolbar } from "/vendor/ag-design/index.js";',
    "",
    "const settings = {",
  ];
  for (const [key, value] of Object.entries(settings))
    lines.push(`  ${key}: ${JSON.stringify(value)},`);
  lines.push("};", "", "const commands = [");
  for (const action of actions) {
    const fields = [];
    for (const [key, value] of Object.entries(action))
      fields.push(`${key}: ${JSON.stringify(value)}`);
    lines.push(`  { ${fields.join(", ")} },`);
  }
  lines.push(
    "];",
    "",
    "const toolbar = createWindowToolbar({",
    "  ...settings,",
    "  actions: commands.map(command => ({",
    "    ...command,",
    '    onClick: () => console.info("Действие в демо", command.id),',
    "  })),",
    "});",
  );
  return lines.join("\n");
}

/** Mount a self-contained AG Media fixture; demo commands never reach the media service. */
export function renderMediaPanelPreview(variantId, { signal } = {}) {
  return renderToolbarPreview(mediaPanel, variantId, signal);
}

/** Render the synthetic queue using only installed commands and the owner's lifetime. */
export function renderQueuePreview(variantId, { signal } = {}) {
  return renderToolbarPreview(queuePanel, variantId, signal);
}

/**
 * Mount one isolated interactive preview with a synchronized code disclosure.
 * @param {object} preset Local toolbar metadata. Imported books never supply commands.
 * @param {string} variantId One of a, b or c.
 * @param {AbortSignal} [signal] Disposes menus, tooltips and listeners on abort.
 * @returns {HTMLElement} A detached preview ready to mount.
 * @throws {RangeError} If the variant ID is unknown.
 */
function renderToolbarPreview(preset, variantId, signal) {
  if (!["a", "b", "c"].includes(variantId))
    throw new RangeError("Unknown toolbar preview variant");
  const root = h("section", {
    className: "media-panel-pilot",
    "data-variant": variantId,
    "data-state": "normal",
    "aria-label": `Живое превью · вариант ${variantId.toUpperCase()}`,
  });
  const stage = h("div", { className: "media-panel-pilot__stage" });
  const status = createStatus({ label: preset.completed, tone: "success" });
  const feedback = h("p", {
    className: "media-panel-pilot__feedback",
    role: "status",
    hidden: true,
  });
  const disclosure = createCodeDisclosure(`Пример кода · вариант ${variantId.toUpperCase()}`);
  const choice = createSegmentedChoice({
    label: "Состояние превью",
    options: states,
    value: "normal",
    onChange: updatePreview,
  });
  const initialOptions = toolbarOptions(preset, variantId, "normal");
  const toolbar = createWindowToolbar(liveOptions(initialOptions));
  const context = h(
    "div",
    { className: "media-panel-pilot__context" },
    h(
      "div",
      { className: "media-panel-pilot__media" },
      h("strong", {}, preset.item),
      h("span", {}, preset.task),
    ),
    status,
  );
  stage.append(toolbar.element, context);
  root.append(
    h(
      "div",
      { className: "media-panel-pilot__controls" },
      choice.element,
      disclosure.trigger,
    ),
    stage,
    feedback,
    disclosure.panel,
  );
  disclosure.update(codeExample(initialOptions));
  if (signal?.aborted) dispose();
  else signal?.addEventListener("abort", dispose, { once: true });
  return root;

  /** Release shared menu, tooltip, and choice listeners before removing the preview. */
  function dispose() {
    disclosure.dispose();
    choice.dispose();
    toolbar.dispose();
    root.remove();
  }

  /** The host normally owns these handlers. Here they only expose the observed command. */
  function liveOptions(options) {
    const actions = options.actions.map((action) => ({
      ...action,
      onClick: () => {
        feedback.textContent = `Демо · ${action.label}`;
        feedback.hidden = false;
      },
    }));
    return { ...options, actions };
  }

  /** Apply the same sample data to toolbar and snippet, including the narrow command count. */
  function updatePreview(state) {
    const options = toolbarOptions(preset, variantId, state);
    root.dataset.state = state;
    status.textContent =
      state === "blocked" ? "Повтор недоступен" : preset.completed;
    status.dataset.tone = state === "blocked" ? "accent" : "success";
    feedback.textContent =
      state === "blocked" ? "Дождитесь завершения текущей обработки." : "";
    feedback.hidden = !feedback.textContent;
    toolbar.setContext(liveOptions(options));
    disclosure.update(codeExample(options));
  }
}
