import { get } from "./api.js";
import { createCodeDisclosure } from "./code-disclosure.js";
import { h } from "./dom.js";
import { qualificationLabel } from "./qualification-label.js";

/** Identify the source even when a book and a registry entry share a title and an ID. */
function origin(item) {
  if (item.kind === "decision") return "Решение · " + item.projectId;
  if (item.projectId) {
    const source = item.refs?.source === "book" ? "Дизайн-бук" : "Реестр";
    return source + " · " + item.projectId;
  }
  return [item.refs?.libraryId || "AG Design", item.refs?.version].filter(Boolean).join(" · ");
}

/**
 * Only the shipped definition can supply a live example. Search snippets are untrusted text.
 * @param {object} item Search result with a versioned reference.
 * @param {Array} components Application's loaded catalog.
 * @returns {object|undefined} The exact installed definition, never a project component with a matching ID.
 */
function localExample(item, components) {
  if (item.projectId || item.kind !== "component" || !item.refs?.version) return;
  const ref = item.refs;
  return components.find(entry => entry.id === item.id && entry.version === ref.version &&
    entry.package === ref.package && entry.exportName === ref.exportName &&
    entry.libraryId === ref.libraryId);
}

/** Explain which source must be checked next without assigning shared usage to a local record. */
function projectAction(item) {
  if (item.kind === "decision") return "Откройте принятое решение и сверьте ограничения своего проекта.";
  if (item.refs?.source === "book") {
    if (item.refs.reviewStatus !== "approved") return "Сравните варианты в дизайн-буке проекта.";
    if (!item.refs.readyForIntegration) return "Проверьте базовые компоненты в книге проекта.";
    return "Откройте выбранный вариант в книге проекта.";
  }
  if (item.projectId) return "Сверьте запись с исходниками проекта. Проверка по книге отсутствует.";
  return "Обновите каталог, чтобы сверить версию и открыть пример.";
}

/**
 * Refresh evidence only for the selected definition. A late response cannot replace another selection.
 * @param {HTMLElement} line Live status for this row only.
 * @param {object} definition Loaded local component.
 * @param {AbortSignal} signal Aborted on navigation, replacement or a new search.
 */
async function showEvidence(line, definition, signal) {
  try {
    const { summary, binding } = await get("components/" + encodeURIComponent(definition.id) + "/checks", { signal });
    if (signal.aborted) return;
    if (summary?.version !== definition.version || binding?.artifactHash !== definition.artifactHash) {
      line.textContent = "Состав каталога изменился. Обновите страницу для проверки.";
      return;
    }
    const date = summary.checkedAt?.slice(0, 10);
    const evidence = date ? " · отчёт автора " + date + " для " + summary.checkedVersion : "";
    const ready = summary.reason === "ready" && summary.readyForConsumer === true;
    const next = ready ? "Запустите проверку продукта." : "Проверьте компонент до внедрения.";
    const status = ready ? "Проверка дизайн-системы пройдена" : qualificationLabel(summary);
    line.textContent = status + evidence + ". " + next;
  } catch {
    if (!signal.aborted) line.textContent = "Статус неизвестен. Повторите проверку в карточке компонента.";
  }
}

/**
 * Mount a single trusted demo. Keep source, history and current evidence distinct.
 * @param {HTMLElement} card Existing result with details, tag filters and the normal navigation target.
 * @param {object} definition Selected catalog item.
 * @param {object} catalog Preview factory and last known usage counts.
 * @param {AbortSignal} signal Lifetime of this selection.
 */
function mountExample(card, definition, catalog, signal) {
  const count = catalog.counts.get(definition.id);
  const history = count === undefined ? "История применений неизвестна" : "Мест применения в истории · " + count;
  const check = h("p", { role: "status", className: "reuse-check" }, "Проверяем версию…");
  const header = h("div", { className: "reuse-example__header" },
    h("strong", {}, "Пример · " + definition.id), h("span", { className: "muted" }, history));
  const box = h("section", { className: "reuse-example", "aria-label": "Пример компонента" }, header);
  if (definition.usageExample) {
    const code = createCodeDisclosure("Пример кода · " + definition.name);
    code.update("import { " + definition.exportName + " } from '" + definition.package + "';\n" + definition.usageExample);
    header.append(code.trigger);
    box.append(code.panel);
    signal.addEventListener("abort", code.dispose, { once: true });
  }
  try {
    const sample = catalog.makeSample(definition);
    signal.addEventListener("abort", () => sample.dispose(), { once: true });
    box.append(sample.element);
  } catch {
    // Keep navigation and evidence usable for a component unsupported by this host.
    box.append(h("p", { role: "alert" }, "Пример недоступен. Откройте карточку компонента."));
  }
  card.querySelector("h2").after(box, check);
  void showEvidence(check, definition, signal);
}

/**
 * Present a single comparison pane beside the list or just below the selected row on narrow screens.
 * @param {Array} items One bounded page of lexical matches.
 * @param {object} catalog Read-only local view model. No approval or usage is written.
 * @param {Function} renderCard Existing detail renderer for full matching reasons and project references.
 * @param {AbortSignal} signal Search request lifetime, including the screen's navigation signal.
 * @returns {HTMLElement} A keyboard-operable set of choices and its current result.
 */
export function createReusePicker(items, catalog, renderCard, signal) {
  const group = h("div", { className: "reuse-picker", role: "group", "aria-label": "Выбор результата" });
  group.style.setProperty("--reuse-rows", String(items.length));
  let current, selection;
  const buttons = items.map((item, index) => {
    const button = h("button", { type: "button", className: "reuse-pick", "aria-pressed": "false" },
      h("strong", {}, item.title || item.id), h("small", {}, origin(item)));
    button.onclick = () => select(index);
    button.onkeydown = event => {
      const positions = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1 };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      const target = buttons[positions[event.key]];
      if (!target) return;
      target.click();
      target.focus();
    };
    return button;
  });
  group.append(...buttons);
  signal.addEventListener("abort", () => selection?.abort(), { once: true });
  select(0);
  return group;

  /** Keep the chosen row mounted so changing the active example never loses keyboard focus. */
  function select(index) {
    const button = buttons[index];
    if (signal.aborted || button === current) return;
    selection?.abort();
    current?.setAttribute("aria-pressed", "false");
    current = button;
    current.setAttribute("aria-pressed", "true");
    selection = new AbortController();
    const item = items[index];
    const card = renderCard(item);
    selection.signal.addEventListener("abort", () => card.remove(), { once: true });
    button.after(card);
    const heading = card.querySelector("h2");
    if (!item.projectId) {
      const meta = card.querySelector(".reuse-card__meta");
      meta.textContent = [meta.textContent, item.refs?.libraryId ? item.refs.version : origin(item)].filter(Boolean).join(" · ");
    }
    if (item.matchedTerms?.length) {
      heading.after(h("p", { className: "muted reuse-origin" }, "Совпало · " + item.matchedTerms.join(", ")));
    }
    const definition = localExample(item, catalog.components);
    if (definition) mountExample(card, definition, catalog, selection.signal);
    else heading.after(h("p", { className: "reuse-check" }, projectAction(item)));
  }
}
