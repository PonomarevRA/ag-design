import { h } from "./dom.js";
import {
  bindTooltip,
  createButton,
  createSegmentedChoice,
  createStatus,
  createWindowToolbar,
} from "./vendor/ag-design/index.js";

const commands = [
  { id: "retry", label: "Повторить этап" },
  { id: "play", label: "Воспроизвести", icon: "play" },
  { id: "refresh", label: "Обновить", icon: "refresh" },
  { id: "expand", label: "Развернуть", icon: "expand" },
  { id: "copy", label: "Скопировать", icon: "copy" },
  { id: "report", label: "Открыть отчёт", icon: "analysis-report" },
  { id: "download", label: "Скачать", icon: "arrow-down" },
];
const states = [
  { value: "normal", label: "Обычное" },
  { value: "blocked", label: "Недоступно" },
  { value: "compact", label: "Узкая панель" },
];
let panelSequence = 0;

/** Keep the actions and data fixed while varying presentation and the chosen demo state. */
function toolbarOptions(variantId, state) {
  const actions = commands.map((command) => {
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
    title: "Анализ видео",
    identity: "AG Media",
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

/** Reveal a read-only code example beside the icon and restore focus when it closes. */
function createCodeDisclosure(variantId) {
  const panelId = `media-panel-code-${++panelSequence}`;
  const label = `Пример кода · вариант ${variantId.toUpperCase()}`;
  const code = h("code");
  const pre = h(
    "pre",
    { tabindex: 0, "aria-label": "Код подключения панели" },
    code,
  );
  const message = h("p", {
    className: "media-panel-pilot__copy-status",
    role: "status",
    hidden: true,
  });
  const opener = createButton({
    label,
    icon: "</>",
    iconOnly: true,
    variant: "quiet",
    onClick: toggle,
  });
  opener.classList.add("media-panel-pilot__code-button");
  opener.setAttribute("aria-controls", panelId);
  opener.setAttribute("aria-expanded", "false");
  opener.removeAttribute("title");
  const close = createButton({
    label: "Закрыть",
    variant: "quiet",
    onClick: () => setOpen(false),
  });
  const copy = createButton({
    label: "Скопировать код",
    icon: "copy",
    onClick: copyExample,
  });
  const panel = h(
    "section",
    {
      id: panelId,
      className: "media-panel-pilot__code",
      hidden: true,
      "aria-label": label,
    },
    h("div", { className: "media-panel-pilot__code-actions" }, copy, close),
    pre,
    message,
  );
  const trigger = h(
    "div",
    { className: "media-panel-pilot__code-trigger" },
    opener,
  );
  const tooltip = bindTooltip({
    trigger: opener,
    container: trigger,
    text: "Показать код подключения",
  });

  /** An open disclosure moves focus to its first action and returns it to the opener on close. */
  function setOpen(open) {
    opener.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
    message.hidden = true;
    if (open) copy.focus();
    else opener.focus();
  }

  /** Toggle the local disclosure with the same native button for pointer and keyboard. */
  function toggle() {
    setOpen(panel.hidden);
  }

  /** Keep the snippet visibly selectable if the current host denies clipboard access. */
  async function copyExample() {
    const snippet = code.textContent;
    let copied = false;
    try {
      await navigator.clipboard.writeText(snippet);
      copied = true;
    } catch {
      /* Fall back to the visible, selectable example. */
    }
    if (panel.hidden || !panel.isConnected || snippet !== code.textContent)
      return;
    if (!copied) pre.focus();
    message.textContent = copied
      ? "Код скопирован."
      : "Выделите код и скопируйте вручную.";
    message.hidden = false;
  }

  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
  });
  return {
    panel,
    trigger,
    dispose: () => tooltip.dispose(),
    /** Follow preview changes even if the code stays open while the reviewer switches state. */
    update(options) {
      code.textContent = codeExample(options);
      message.hidden = true;
    },
  };
}

/** Mount a self-contained AG Media fixture; demo commands never reach the media service. */
export function renderMediaPanelPreview(variantId, { signal } = {}) {
  if (!["a", "b", "c"].includes(variantId))
    throw new RangeError("Unknown AG Media preview variant");
  const root = h("section", {
    className: "media-panel-pilot",
    "data-variant": variantId,
    "data-state": "normal",
    "aria-label": `Живое превью · вариант ${variantId.toUpperCase()}`,
  });
  const stage = h("div", { className: "media-panel-pilot__stage" });
  const status = createStatus({ label: "Этап завершён", tone: "success" });
  const feedback = h("p", {
    className: "media-panel-pilot__feedback",
    role: "status",
    hidden: true,
  });
  const disclosure = createCodeDisclosure(variantId);
  const choice = createSegmentedChoice({
    label: "Состояние превью",
    options: states,
    value: "normal",
    onChange: updatePreview,
  });
  const initialOptions = toolbarOptions(variantId, "normal");
  const toolbar = createWindowToolbar(liveOptions(initialOptions));
  const context = h(
    "div",
    { className: "media-panel-pilot__context" },
    h(
      "div",
      { className: "media-panel-pilot__media" },
      h("strong", {}, "Интервью.mp4"),
      h("span", {}, "Распознавание речи"),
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
  disclosure.update(initialOptions);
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
    const options = toolbarOptions(variantId, state);
    root.dataset.state = state;
    status.textContent =
      state === "blocked" ? "Повтор недоступен" : "Этап завершён";
    status.dataset.tone = state === "blocked" ? "accent" : "success";
    feedback.textContent =
      state === "blocked" ? "Дождитесь завершения текущей обработки." : "";
    feedback.hidden = !feedback.textContent;
    toolbar.setContext(liveOptions(options));
    disclosure.update(options);
  }
}
