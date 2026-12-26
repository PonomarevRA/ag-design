import { createReusePicker } from "./reuse-picker.js";
import { get } from "./api.js";
import { h } from "./dom.js";
import { createButton, createEmptyState } from "./vendor/ag-design/index.js";

const reviewLabels = { pending: "Ожидает выбора A/B/C", approved: "Вариант выбран" };
const lifecycleLabels = { draft: "Черновик компонента", candidate: "Кандидат" };
const domains = { reuse: "Компоненты и решения", grids: "Сетки и правила", colors: "Цветовые схемы" };
const guidanceLabels = {
  grid: "Сетка", "grid-rule": "Правило сеток", "color-profile": "Цветовой профиль", "color-rule": "Правило цвета",
};
const chapterLabels = {
  "layout-grid-selection": "Выбор сетки", "nested-layout-grids": "Вложенные сетки",
  "layout-grid-inspection": "Проверка сетки", color: "Правила цвета",
};
const roleLabels = { accent: "Акцент", surface: "Фон", text: "Текст", success: "Успех", danger: "Ошибка" };


/** Add optional filters without changing route names or exposing arbitrary hrefs from records. */
export function reuseQuery(path, filters) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value !== "" && value !== undefined && value !== null) query.set(name, value);
  }
  return query.size ? `${path}?${query}` : path;
}

/** Associate a native control and its optional format hint with its visible label. */
export function reuseField(label, control, hint) {
  const id = `${control.id}-hint`;
  if (hint) control.setAttribute("aria-describedby", id);
  return h("label", { className: "ag-field" },
    h("span", { className: "ag-field__label" }, label), control,
    hint ? h("span", { id, className: "muted reuse-field-hint" }, hint) : null);
}

/** Split the visible comma-separated filter or metadata list. The service validates tag identifiers. */
export function tagList(value) {
  return [...new Set(value.split(",").map(tag => tag.trim()).filter(Boolean))];
}

/** Mount lexical lookup without mutating legacy catalog search or its filters. */
export function renderReuseWorkspace(container, { signal, componentLink, savedFilters, rememberFilters, catalog }) {
  const query = h("input", { id: "reuse-q", className: "ag-input", "data-ag-width": "content", "data-ag-width-min-em": 8, type: "search", maxlength: 256,
    placeholder: "Например, колонки для дашборда", autocomplete: "off" });
  const route = new URL(location.href);
  const kind = h("select", { id: "reuse-kind", className: "ag-input", "data-ag-width": "content", "data-ag-width-min-em": 8 },
    Object.entries(domains).map(([id, label]) => h("option", { value: id }, label)));
  const initialKind = savedFilters?.kind ?? route.searchParams.get("kind");
  kind.value = Object.hasOwn(domains, initialKind) ? initialKind : "reuse";
  const project = h("input", { id: "reuse-project", className: "ag-input", maxlength: 80,
    placeholder: "ag-media", spellcheck: "false" });
  const tags = h("input", { id: "reuse-tags", className: "ag-input", "data-ag-width": "content", "data-ag-width-min-em": 8, maxlength: 1040,
    placeholder: "menu, keyboard", spellcheck: "false" });
  query.value = savedFilters?.q ?? route.searchParams.get("q") ?? "";
  project.value = savedFilters?.projectId ?? route.searchParams.get("projectId") ?? "";
  tags.value = savedFilters?.tags ?? route.searchParams.get("tags") ?? "";
  const search = createButton({ label: "Найти", variant: "primary" });
  search.type = "submit";
  const projectField = reuseField("Сначала из проекта", project);
  projectField.hidden = kind.value === "grids";
  const form = h("form", { className: "reuse-form", "data-ag-width": "fill" },
    h("div", { className: "reuse-fields" },
      reuseField("Поиск по задаче, названию или имени в коде", query),
      reuseField("Раздел", kind)),
    h("div", { className: "reuse-fields" },
      projectField,
      reuseField("Теги через запятую", tags)),
    h("div", { className: "reuse-actions" },
      search, h("a", { href: "/#catalog" }, "Вернуться в каталог")));
  const status = h("p", { className: "muted", role: "status" });
  const results = h("div", { className: "reuse-results", "aria-label": "Результаты поиска" });
  container.replaceChildren(h("section", { className: "reuse-workspace", "aria-label": "Поиск для переиспользования" },
    form, status, results));
  let pending;
  const remember = () => rememberFilters({
    q: query.value, projectId: project.value, tags: tags.value, kind: kind.value,
  });
  form.addEventListener("input", remember);
  kind.addEventListener("change", () => {
    projectField.hidden = kind.value === "grids";
    tags.value = "";
    form.requestSubmit();
  });

  /** Add an exact tag and return focus to the filter before replacing the result list. */
  function filterByTag(tag) {
    const selected = tagList(tags.value);
    const next = selected.includes(tag) ? selected.filter(value => value !== tag) : [...selected, tag];
    tags.value = next.join(", ");
    tags.focus();
    form.requestSubmit();
  }

  /** Cancel a superseded search and let only the newest navigation-owned response update results. */
  async function run() {
    pending?.abort();
    const owner = new AbortController();
    pending = owner;
    const requestSignal = AbortSignal.any([signal, owner.signal]);
    const submittedTags = tags.value;
    const selected = tagList(submittedTags);
    const filters = { q: query.value.trim(), kind: kind.value, tags: selected.join(","),
      projectId: projectField.hidden ? "" : project.value.trim() };
    status.textContent = "Ищем…";
    results.setAttribute("aria-busy", "true");
    try {
      const { items, total, truncated, projectItemsTruncated, coverage } = await get(reuseQuery("reuse", { ...filters, limit: 12 }), { signal: requestSignal });
      requestSignal.throwIfAborted();
      const appliedTags = coverage?.requiredTags ?? selected;
      if (tags.value === submittedTags) {
        tags.value = appliedTags.join(", ");
        remember();
      }
      const renderCard = item => renderReuseResult(item, appliedTags, filterByTag, componentLink);
      if (!items.length) {
        results.replaceChildren(createEmptyState({ title: "Совпадений нет", description: coverage?.ambiguousNegation
          ? "Опишите желаемый результат без исключений в формулировке."
          : "Уточните запрос или снимите один из тегов." }));
      } else if (filters.kind === "reuse" && catalog) {
        results.replaceChildren(createReusePicker(items, catalog, renderCard, requestSignal));
      } else {
        results.replaceChildren(h("ul", { className: "reuse-results__list" },
          items.map(item => h("li", {}, renderCard(item)))));
      }
      const count = truncated ? `Показано ${items.length} из ${total}. Уточните запрос или добавьте тег.`
        : `Найдено: ${total ?? items.length}.`;
      status.textContent = projectItemsTruncated ? `${count} Поиск охватил только часть каталога выбранного проекта.` : count;
    } catch (error) {
      if (requestSignal.aborted) return;
      results.replaceChildren(h("p", { role: "alert" }, error.message));
      status.textContent = "Поиск не выполнен.";
    } finally {
      if (!requestSignal.aborted) results.setAttribute("aria-busy", "false");
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    remember();
    const address = new URL(location.href);
    for (const [key, value] of Object.entries({ q: query.value.trim(), kind: kind.value,
      projectId: projectField.hidden ? "" : project.value.trim(), tags: tags.value.trim() })) {
      if (value) address.searchParams.set(key, value);
      else address.searchParams.delete(key);
    }
    history.replaceState(null, "", address);
    void run();
  });
  void run();
}

/**
 * Show a palette's declared ownership even when the reason list is collapsed.
 * @param {object} refs Project comparison recorded by the search service.
 * @returns {string} A human-readable distinction between a match and an unverified profile.
 */
function profileBinding(refs) {
  if (refs?.projectMatch === true) return "Профиль связан с выбранным проектом.";
  if (refs?.projectMatch === false) return "Связь с выбранным проектом не подтверждена.";
  return "Укажите проект, чтобы проверить привязку профиля.";
}

/** Render matched candidates through literal text and links to trusted app routes. */
function renderReuseResult(item, selected, filterByTag, componentLink) {
  const isDecision = item.kind === "decision";
  const title = item.title || item.id;
  const guidance = guidanceLabels[item.kind];
  let target;
  if (isDecision) {
    target = h("a", { href: `${reuseQuery("/", { decisionProject: item.projectId, decisionId: item.id })}#usage` }, title);
  } else if (guidance) {
    const sectionId = item.refs?.wikiSectionId ?? item.refs?.sectionIds?.[0];
    if (sectionId && item.kind !== "color-profile") target = chapterLink(sectionId, title);
  } else {
    target = componentLink({ componentId: item.id, projectId: item.projectId, version: item.refs?.version,
      hasProjectBook: Boolean(item.refs?.hasProjectBook) }, title);
  }
  const kind = guidance || (isDecision ? "Решение" : "Компонент");
  const source = { book: "Дизайн-бук", registry: "Отдельная запись" }[item.refs?.source];
  const readiness = reviewLabels[item.refs?.reviewStatus] || lifecycleLabels[item.refs?.lifecycle];
  const meta = [kind, item.projectId, item.refs?.libraryId, source, readiness].filter(Boolean).join(" · ");
  const reasons = item.reasons || [];
  return h("article", { className: "reuse-card" },
    h("p", { className: "muted reuse-card__meta" }, meta),
    h("h2", {}, target || title),
    item.unmatchedTerms?.length ? h("p", {}, `Частичное совпадение. Нет подтверждения для «${item.unmatchedTerms.join(", ")}».`) : null,
    item.kind === "color-profile" ? h("p", {}, profileBinding(item.refs)) : null,
    item.refs?.source === "book" ? h("p", {}, item.refs.readyForIntegration
      ? "Допуск к интеграции подтверждён." : "Допуск к интеграции не подтверждён.") : null,
    item.summary ? h("p", {}, item.summary) : null,
    item.tags?.length ? h("div", { className: "reuse-tags", "aria-label": "Теги" },
      item.tags.map(tag => {
        if (!item.filterableTags?.includes(tag)) return h("span", { className: "reuse-tags__label" }, tag);
        const button = createButton({ variant: "quiet", label: tag, onClick: () => filterByTag(tag) });
        button.setAttribute("aria-pressed", String(selected.includes(tag)));
        return button;
      })) : null,
    reasons.length ? h("details", {}, h("summary", {}, "Почему найдено"),
      h("ul", {}, reasons.map(reason => h("li", {}, reason)))) : null,
    guidance ? renderGuidanceReferences(item.kind, item.refs) : null,
    item.kind === "component" && item.projectId ? renderProjectReferences(item.refs, componentLink) : null);
}

/** Open a named section through the app's portable read-only route. */
function chapterLink(id, label) {
  return h("a", { className: "reuse-rule-link", href: `${reuseQuery("/", { ruleSection: id })}#rules` }, label);
}

/** Show existing role colors or the related grid rules without applying any settings. */
function renderGuidanceReferences(kind, refs = {}) {
  const { sectionIds = [], wikiSectionId, roles, avoid } = refs;
  if (kind === "color-profile") {
    const examples = Object.entries(roles || {}).map(([mode, values]) => h("div", {},
      h("h3", {}, mode === "light" ? "Светлая тема" : "Тёмная тема"),
      h("ul", { className: "reuse-color-roles" }, Object.entries(values).map(([role, value]) => {
        const swatch = h("span", { className: "reuse-color-swatch", "aria-hidden": "true" });
        if (/^#[0-9a-f]{6}$/i.test(value)) swatch.style.backgroundColor = value;
        return h("li", {}, swatch, roleLabels[role], " ", h("code", {}, value));
      }))));
    return h("details", { className: "reuse-guidance-details", "data-ag-width": "content", "data-ag-width-min-em": 8 },
      h("summary", {}, "Цветовые роли"), examples,
      sectionIds.map(id => chapterLink(id, chapterLabels[id] || id)));
  }
  if (kind !== "grid") return null;
  return h("details", { className: "reuse-guidance-details", "data-ag-width": "content", "data-ag-width-min-em": 8 },
    h("summary", {}, "Ограничения и связанные правила"),
    avoid ? h("p", {}, avoid) : null,
    h("ul", {}, sectionIds.filter(id => id !== wikiSectionId).map(id =>
      h("li", {}, chapterLink(id, chapterLabels[id] || id)))));

}

/** Make literal code facts and base components inspectable for standalone project declarations. */
function renderProjectReferences(refs, componentLink) {
  const { baseComponentIds = [], codeFacts = [], locations = [] } = refs || {};
  if (!baseComponentIds.length && !codeFacts.length && !locations.length) return null;
  return h("details", {}, h("summary", {}, "Ссылки и исходники"),
    baseComponentIds.length ? h("ul", { "aria-label": "Базовые компоненты" },
      baseComponentIds.map(componentId => h("li", {}, componentLink({ componentId }, componentId) || componentId))) : null,
    codeFacts.length ? h("ul", { "aria-label": "Статические ссылки на код" }, codeFacts.map(fact => h("li", {},
      h("strong", {}, fact.symbol), " · ", h("code", {}, fact.path), fact.revision ? ` · ${fact.revision}` : "",
      fact.evidence ? h("p", { className: "muted" }, fact.evidence) : null))) : null,
    locations.length ? h("ul", { "aria-label": "Расположение" },
      locations.map(path => h("li", {}, h("code", {}, path)))) : null);
}
