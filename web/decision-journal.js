import { get, post } from "./api.js";
import { h } from "./dom.js";
import { reuseField, reuseQuery, tagList } from "./reuse-workspace.js";
import { createButton, createEmptyState } from "./vendor/ag-design/index.js";

const endpoint = "design-decisions";
const stateLabel = { draft: "Черновик", accepted: "Принято" };
const listLimit = 20;

/** Keep the journal beside design debt and allow a debt row to open a linked draft. */
export function createDecisionJournal({ signal, componentLink }) {
  const params = new URLSearchParams(location.search);
  const project = h("input", { id: "decision-project-filter", className: "ag-input",
    placeholder: "ag-media", maxlength: 80 });
  project.value = params.get("decisionProject") || "";
  const filter = h("select", { id: "decision-status-filter" },
    h("option", { value: "" }, "Все"),
    h("option", { value: "accepted" }, "Принятые"),
    h("option", { value: "draft" }, "Черновики"));
  const list = h("div", { className: "decision-list" });
  const detail = h("div", { className: "decision-detail" });
  const status = h("p", { role: "status", className: "muted" });
  const filterButton = createButton({ label: "Фильтровать" });
  filterButton.type = "submit";
  const filters = h("form", { className: "reuse-filters" },
    reuseField("Проект", project), reuseField("Статус", filter), filterButton);
  const controls = h("div", { className: "reuse-actions" });
  const element = h("section", { className: "reuse-workspace detail-section", "aria-labelledby": "design-decisions-heading" },
    h("h2", { id: "design-decisions-heading" }, "Журнал решений"),
    h("p", { className: "muted" }, "Решённые задачи, выбранные компоненты и ссылки на исходники."),
    filters, controls, status, detail, list);
  let listOwner;
  let detailOwner;
  let selection = 0;

  /** Fetch one page for the current filter without allowing an older page to replace it. */
  async function load(offset = 0, focus = false, previousOffsets = []) {
    listOwner?.abort();
    listOwner = new AbortController();
    const requestSignal = AbortSignal.any([listOwner.signal, signal]);
    const route = reuseQuery(endpoint, {
      projectId: project.value.trim(), status: filter.value, limit: listLimit, offset,
    });
    list.setAttribute("aria-busy", "true");
    try {
      const { items, nextOffset } = await get(route, { signal: requestSignal });
      requestSignal.throwIfAborted();
      const heading = h("h3", { tabindex: "-1" }, "Записи журнала");
      const paging = h("div", { className: "reuse-actions" },
        previousOffsets.length ? createButton({ label: "Предыдущие записи",
          onClick: () => void load(previousOffsets.at(-1), true, previousOffsets.slice(0, -1)) }) : null,
        Number.isSafeInteger(nextOffset) && nextOffset > offset ? createButton({ label: "Следующие записи",
          onClick: () => void load(nextOffset, true, [...previousOffsets, offset]) }) : null);
      list.replaceChildren(heading, items.length
        ? h("ul", { className: "decision-list__rows" }, items.map(record => h("li", {},
          createButton({ label: record.title, variant: "quiet", onClick: () => void show(record.projectId, record.id, true) }),
          h("span", { className: "muted" }, `${record.projectId} · ${stateLabel[record.status] || record.status}`))))
        : createEmptyState({ title: "Записей пока нет", description: "Откройте другой проект или добавьте решение." }),
      paging);
      if (focus) heading.focus();
    } catch (error) {
      if (!requestSignal.aborted) list.replaceChildren(h("p", { role: "alert" }, error.message));
    } finally {
      if (!requestSignal.aborted) list.setAttribute("aria-busy", "false");
    }
  }

  /** Read the exact revision before displaying detail or unlocking a write. */
  async function show(projectId, decisionId, focus = false) {
    detailOwner?.abort();
    detailOwner = new AbortController();
    const requestSignal = AbortSignal.any([detailOwner.signal, signal]);
    const own = ++selection;
    detail.replaceChildren(h("p", { className: "muted" }, "Открываем запись…"));
    try {
      const { decision } = await get(reuseQuery(endpoint, { projectId, decisionId }), { signal: requestSignal });
      requestSignal.throwIfAborted();
      const heading = h("h3", { tabindex: "-1" }, decision.title);
      const actions = h("div", { className: "reuse-actions" },
        createButton({ label: "Редактировать", onClick: () => edit(decision) }));
      if (decision.status === "draft") {
        actions.append(
          createButton({ label: "Принять решение", variant: "primary", disabled: !decision.outcome,
            onClick: async event => {
              const button = event.currentTarget;
              button.disabled = true;
              const alert = h("p", { role: "alert" });
              actions.after(alert);
              try {
                await post(endpoint, {
                  projectId, decisionId, expectedRevision: decision.revision,
                  definition: { ...decisionDefinition(decision), status: "accepted" },
                });
                if (signal.aborted || selection !== own) return;
                status.textContent = "Решение принято.";
                void load();
                await show(projectId, decisionId, true);
              } catch (error) {
                if (!signal.aborted && selection === own) showWriteError(alert, error);
              } finally {
                button.disabled = false;
                if (!alert.textContent) alert.remove();
              }
            } }));
        if (!decision.outcome) actions.append(h("p", { className: "muted" }, "Добавьте итог, чтобы принять решение."));
      }
      detail.replaceChildren(h("article", { className: "reuse-card" }, heading,
        h("p", { className: "muted" }, `${projectId} · ${stateLabel[decision.status]}`),
        renderDecisionFacts(decision, componentLink), actions));
      if (focus) heading.focus();
    } catch (error) {
      if (!requestSignal.aborted) detail.replaceChildren(h("p", { role: "alert" }, error.message));
    }
  }

  /** Keep a write tied to its original selection even if the reader opens another entry. */
  function edit(record = {}) {
    detailOwner?.abort();
    const own = ++selection;
    const editor = buildDecisionEditor(record, async payload => {
      await post(endpoint, payload);
      if (signal.aborted || selection !== own) return;
      status.textContent = record.status === "accepted" ? "Изменения сохранены." : "Черновик сохранён.";
      if (project.value && project.value !== payload.projectId) project.value = payload.projectId;
      if (filter.value && filter.value !== payload.definition.status) filter.value = payload.definition.status;
      void load();
      await show(payload.projectId, payload.decisionId, true);
    }, () => {
      if (record.revision) void show(record.projectId, record.id, true);
      else {
        detail.replaceChildren();
        add.focus();
      }
    });
    detail.replaceChildren(editor);
    editor.querySelector("#decision-title").focus();
  }

  const add = createButton({ label: "Новое решение", variant: "primary",
    onClick: () => edit({ projectId: project.value.trim() }) });
  controls.append(add);
  filters.addEventListener("submit", event => {
    event.preventDefault();
    void load();
  });
  void load();
  const requestedId = params.get("decisionId");
  if (requestedId && project.value) void show(project.value, requestedId, true);
  return {
    element,
    fromDebt(record) {
      edit({
        projectId: record.consumerId, problem: record.summary, debtIds: [record.id],
        componentRefs: [{ componentId: record.componentId, version: record.targetVersion }],
      });
    },
  };
}

/** Project a stored record onto the public write contract. */
function decisionDefinition({ title, problem, outcome, rationale, tags, componentRefs, evidence, debtIds }) {
  return { title, problem, outcome, rationale, tags, componentRefs, evidence, debtIds };
}

/** Keep the current editor and offer a fresh revision on a conflict. */
function showWriteError(alert, error) {
  alert.textContent = error.message.includes("HTTP 409")
    ? "Запись изменилась. Скопируйте свои правки и откройте свежую редакцию из журнала."
    : error.message;
}

/** Show the decision's actual text and cite project paths without turning them into arbitrary URLs. */
function renderDecisionFacts(decision, componentLink) {
  const facts = [
    ["Задача", decision.problem], ["Итог", decision.outcome], ["Обоснование", decision.rationale],
    ["Теги", decision.tags?.join(", ")],
    ["Компоненты", decision.componentRefs?.length ? h("ul", {},
      decision.componentRefs.map(ref => h("li", {},
        componentLink(ref, ref.componentId) || ref.componentId,
        ref.version ? ` · версия ${ref.version}` : "",
        ref.projectId ? ` · ${ref.projectId}` : ""))) : null],
    ["Источники", decision.evidence?.length ? h("ul", {},
      decision.evidence.map(item => h("li", {}, item.label, " · ", h("code", {}, item.path),
        item.revision ? ` · ${item.revision}` : ""))) : null],
    ["Дизайн-долг", decision.debtIds?.length ? h("ul", {},
      decision.debtIds.map(id => h("li", {}, h("code", {}, id)))) : null],
  ];
  return h("dl", { className: "decision-facts" },
    facts.filter(([, value]) => value).map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value))));
}

/** Render one bounded draft editor; accepting a record remains a separate reader action. */
function buildDecisionEditor(record, save, cancel) {
  const draftId = record.id || `decision-${crypto.randomUUID()}`;
  const project = h("input", { id: "decision-project", className: "ag-input", required: true, maxlength: 80,
    readOnly: Boolean(record.revision), value: record.projectId || "" });
  const title = h("input", { id: "decision-title", className: "ag-input", required: true, maxlength: 160,
    value: record.title || "" });
  const problem = textArea("problem", record.problem, { required: true });
  const outcome = textArea("outcome", record.outcome, { required: record.status === "accepted" });
  const rationale = textArea("rationale", record.rationale);
  const tags = h("input", { id: "decision-tags", className: "ag-input", maxlength: 384, value: record.tags?.join(", ") || "" });
  const formatRef = ref => `${ref.projectId ? `${ref.projectId}/` : ""}${ref.componentId}${ref.version ? `@${ref.version}` : ""}`;
  const refs = textArea("components", record.componentRefs?.map(formatRef).join("\n"), { maxlength: 3000 });
  const evidence = textArea("evidence", record.evidence?.map(ref => [ref.path, ref.label, ref.revision].filter(Boolean).join(" | ")).join("\n"), { maxlength: 6000 });
  const accepted = record.status === "accepted";
  const submit = createButton({ label: accepted ? "Сохранить изменения" : "Сохранить черновик", variant: "primary" });
  submit.type = "submit";
  const alert = h("p", { role: "alert" });
  const form = h("form", { className: "reuse-card reuse-form" },
    h("h3", {}, record.revision ? (accepted ? "Редактировать принятое решение" : "Редактировать черновик") : "Новое решение"),
    h("div", { className: "reuse-fields" }, reuseField("Проект", project), reuseField("Название", title)),
    reuseField("Задача", problem),
    reuseField("Итог", outcome), reuseField("Почему так решили", rationale),
    reuseField("Теги через запятую", tags),
    reuseField("Компоненты", refs, "По одному на строку. Формат: [проект/]компонент[@версия]."),
    reuseField("Свидетельства", evidence, "По одному на строку. Формат: путь в проекте | подпись | ревизия (при наличии)."),
    record.debtIds?.length ? h("p", { className: "muted" }, `Связанный дизайн-долг: ${record.debtIds.join(", ")}`) : null,
    alert,
    h("div", { className: "reuse-actions" },
      submit, createButton({ label: "Отмена", variant: "quiet", onClick: cancel })));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    alert.textContent = "";
    try {
      await save({
        projectId: project.value.trim(), decisionId: draftId, expectedRevision: record.revision ?? null,
        definition: {
          title: title.value.trim(), problem: problem.value.trim(), outcome: outcome.value.trim(),
          rationale: rationale.value.trim(), tags: tagList(tags.value),
          componentRefs: refs.value === refs.defaultValue ? (record.componentRefs || []) : readComponentRefs(refs.value),
          evidence: evidence.value === evidence.defaultValue ? (record.evidence || []) : readEvidence(evidence.value),
          debtIds: record.debtIds || [], status: accepted ? "accepted" : "draft",
        },
      });
    } catch (error) {
      showWriteError(alert, error);
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}

/** Use native textareas for literal notes and bounded reference lists. */
function textArea(name, value = "", attributes = {}) {
  return h("textarea", { id: `decision-${name}`, className: "ag-input", rows: 3, maxlength: 1024, ...attributes }, value);
}

function fieldLines(value) {
  return value.split("\n").map(line => line.trim()).filter(Boolean);
}

/** Parse the displayed external-reference grammar without silently dropping malformed rows. */
function readComponentRefs(value) {
  return fieldLines(value).map(line => {
    const match = /^(?:([^/@\s]+)\/)?([^/@\s]+)(?:@([^/@\s]+))?$/.exec(line);
    if (!match) throw new Error(`Проверьте ссылку на компонент «${line}».`);
    const [, projectId, componentId, version] = match;
    return { componentId, version, projectId };
  });
}

/** Parse relative source references; the server validates file paths and sizes. */
function readEvidence(value) {
  return fieldLines(value).map(line => {
    const [path, label, revision, ...extra] = line.split(/\s*\|\s*/);
    if (!path || !label || extra.length) throw new Error(`Проверьте строку свидетельства «${line}».`);
    return { path, label, revision: revision || undefined };
  });
}
