import { get } from "./api.js";
import { h } from "./dom.js";
import { renderRecommendationResults } from "./recommendation-results.js";
import {
  createButton,
  createSelect,
  createNotice,
  applyColorProfile,
  evaluateColorPair,
  createStatus,
} from "./vendor/ag-design/index.js";

/**
 * Render guidance within an optional navigation-owned read lifetime.
 * @param {HTMLElement} parent Host screen region replaced synchronously on mount.
 * @param {object} options Optional AbortSignal cancels pending reads and disposes controls immediately.
 * @returns {Promise<Function>} Idempotent teardown; abort never submits or retries writes.
 */
export async function renderRecommendations(parent, {
  signal, initialSearch, focusSearch = false, onSearch, onOpenChapter, onOpenComponent,
} = {}) {
  const root = h("section", { className: "recommendation-workspace", "data-ag-width": "fill" }),
    output = h("section", { className: "recommendation-results", "data-ag-width": "fill" }),
    color = h("details", { className: "detail-disclosure recommendation-reference" },
      h("summary", {}, "Цветовые профили и контраст"));
  parent.replaceChildren(root);
  const query = h("input", {
      placeholder: "Например, поля формы в одну строку",
      id: "recommendation-query",
      maxLength: 256,
      value: initialSearch?.query || "",
    }),
    project = h("input", { value: initialSearch?.project ?? "ag-design", maxLength: 128 });
  const stageControl = createSelect({ label: "Этап", value: initialSearch?.stage, options: [
    {value:"plan",label:"Планирование"}, {value:"layout",label:"Компоновка"},
    {value:"component",label:"Компонент"}, {value:"review",label:"Ревью"},
    {value:"release",label:"Выпуск"},
  ]});
  const platformControl = createSelect({label:"Платформа", value: initialSearch?.platform, options: [
    {value:"web",label:"Браузер"}, {value:"macos",label:"macOS"},
    {value:"windows",label:"Windows"}, {value:"linux",label:"Linux"},
  ]});
  const stage = stageControl.select, platform = platformControl.select;
  const form = h("form", { className: "recommendation-form", "data-ag-width": "fill", role: "search", "aria-label": "Подбор для задачи" });
  const submit = createButton({ label: "Подобрать", variant: "primary" });
  submit.type = "submit";
  const context = h("details", { className: "detail-disclosure recommendation-context" },
    h("summary", {}, "Этап, платформа и проект"),
    h("div", { className: "recommendation-context-fields", "data-ag-width": "fill", "data-ag-form-row": "auto" },
      stageControl.element, platformControl.element,
      h("div", { className: "ag-field", "data-ag-form-field": true },
        h("label", { for: "recommendation-project" }, "Проект"), project)));
  project.id = "recommendation-project";
  for (const field of context.querySelectorAll(".ag-select, .ag-field")) {
    field.setAttribute("data-ag-width", "content");
    field.setAttribute("data-ag-width-min-em", "8");
  }
  stageControl.element.setAttribute("data-ag-form-field", "");
  platformControl.element.setAttribute("data-ag-form-field", "");
  const examples = h("div", { className: "recommendation-examples", "aria-label": "Примеры запросов" });
  for (const example of ["Выравнивание полей", "Сетка", "Цветные пятна на фоне", "Figma"]) {
    examples.append(createButton({ label: example, variant: "quiet", onClick() {
      query.value = example;
      form.requestSubmit();
    } }));
  }
  form.append(h("div", { className: "recommendation-search" },
    h("label", { for: query.id }, "Что проектируем"),
    h("div", { className: "recommendation-search-controls" }, query, submit)),
    examples, context);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void load();
  });
  const location = h("p", { className: "muted" }, "Читаем расположение библиотеки…");
  const freshness = h("p", { className: "recommendation-freshness", role: "status" });
  root.append(h("section", { className: "recommendation-brief" }, form, freshness), output, color,
    h("details", { className: "detail-disclosure" }, h("summary", {}, "Хранение библиотеки"), location));
  let generation = 0, disposed = false, loadController = null,
    restoreProfile = () => {};
  /** Input changes invalidate the displayed request scope and abort only an obsolete read. */
  function changeScope() {
    generation++;
    loadController?.abort();
    loadController = null;
    submit.disabled = false;
    output.dataset.stale = "true";
    output.inert = true;
    output.removeAttribute("aria-busy");
    freshness.textContent = "Условия изменились. Обновите подбор для текущей задачи.";
  }
  form.addEventListener("input", changeScope, true);
  form.addEventListener("change", changeScope, true);
  /** Release public control listeners as well as the profile on navigation or a late response. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    generation++;
    signal?.removeEventListener("abort", dispose);
    loadController?.abort();
    form.removeEventListener("input", changeScope, true);
    form.removeEventListener("change", changeScope, true);
    restoreProfile();
    stageControl.dispose();
    platformControl.dispose();
  }
  signal?.addEventListener("abort", dispose, { once: true });
  if (signal?.aborted) {
    dispose();
    return dispose;
  }
  /** Keep late responses inside the requesting page; absence of a matching component is a usable guidance state. */
  async function load() {
    if (disposed) return;
    loadController?.abort();
    loadController = new AbortController();
    const signal = loadController.signal;
    const current = ++generation;
    const search = { query: query.value.trim(), project: project.value, stage: stage.value, platform: platform.value };
    const requestedQuery = search.query;
    onSearch?.(search);
    submit.disabled = true;
    output.inert = false;
    delete output.dataset.stale;
    output.setAttribute("aria-busy", "true");
    freshness.textContent = requestedQuery ? "Подбираем рекомендации…" : "Опишите задачу или выберите пример.";
    output.replaceChildren();
    try {
      const params = new URLSearchParams({
        q: requestedQuery, project: search.project, stage: search.stage, platform: search.platform,
      });
      const sections = new URLSearchParams({ q: requestedQuery, limit: 4, locale: "ru", audience: "user" });
      // Authored chapter matches remain available while the optional discovery index warms up.
      const chapterRead = requestedQuery ? get("rule-sections?" + sections, { signal }).catch(() => null) : null;
      const [result, page] = await Promise.all([get("recommendations?" + params, { signal }), chapterRead]);
      const chapters = new Map();
      const term = requestedQuery.toLocaleLowerCase("ru");
      const direct = [...(page?.items || [])];
      const adviceOrder = new Map((result.recommendations || []).map((item, index) => [item.id, index]));
      const titleMatch = (chapter) => Number(chapter.title.toLocaleLowerCase("ru").includes(term));
      direct.sort((left, right) => {
        const leftRank = adviceOrder.get(left.id) ?? adviceOrder.size;
        const rightRank = adviceOrder.get(right.id) ?? adviceOrder.size;
        return leftRank - rightRank || titleMatch(right) - titleMatch(left);
      });
      const candidates = result.knowledgeCandidates || [];
      const normalizedQuery = term.replace(/\s+/g, " ");
      const authored = [
        ...direct.filter(item => normalizedQuery.includes(" ") && item.tags?.some(
          tag => tag.toLocaleLowerCase("ru").trim().replace(/\s+/g, " ") === normalizedQuery,
        )),
        ...candidates.filter(item => item.methods?.includes("authored-phrase")),
      ];
      for (const item of [...authored, ...direct, ...candidates])
        if (!chapters.has(item.id)) chapters.set(item.id, item);
      result.knowledgeCandidates = [...chapters.values()];
      if (disposed || !root.isConnected || current !== generation) return;
      freshness.textContent = requestedQuery ? "Подбор готов." : "Опишите задачу или выберите пример.";
      renderRecommendationResults(output, result, requestedQuery, {
        onOpenComponent, onOpenChapter, preferChapters: authored.length > 0,
      });
    } catch (error) {
      if (root.isConnected && current === generation) {
        freshness.textContent = "Подбор не загрузился. Повторите запрос.";
        output.replaceChildren(createNotice({ text: error.message, tone: "danger" }));
      }
    } finally {
      if (current === generation) {
        submit.disabled = false;
        output.removeAttribute("aria-busy");
      }
    }
  }
  if (focusSearch) query.focus();
  const initialResults = load();
  try {
    const [profiles, library] = await Promise.all([
      get("profiles", { signal }),
      get("library", { signal }),
    ]);
    if (disposed || !root.isConnected) return dispose;
    location.textContent = `Внешняя библиотека: ${library.directory}. Компоненты и пакеты сохраняются отдельно от приложения.`;
    if (!profiles.items.length) {
      color.hidden = true;
      await initialResults;
      return dispose;
    }
    const select = h("select", { "aria-label": "Цветовой профиль" }),
      theme = h("select", { "aria-label": "Тема профиля" });
    for (const profile of profiles.items)
      select.append(h("option", { value: profile.id }, profile.name));
    for (const value of ["light", "dark"])
      theme.append(h("option", { value }, value));
    select.value = "design";
    const sample = h("div", { className: "profile-preview" }),
      scores = h("div", { className: "score-grid" });
    color.append(
      h(
        "p",
        {},
        "Рекомендательный вес: APCA 70%, WCAG2 30%. Провал AA остаётся отдельным провалом. Это не сертификация интерфейса.",
      ),
      h("div", { className: "action-row" },
        h("label", { className: "ag-field" }, "Цветовой профиль", select),
        h("label", { className: "ag-field" }, "Оформление", theme)),
      sample,
      scores,
    );
    const render = () => {
      restoreProfile();
      const profile =
        profiles.items.find((item) => item.id === select.value) ||
        profiles.items[0];
      restoreProfile = applyColorProfile(sample, profile, theme.value);
      sample.replaceChildren(
        h("strong", {}, "Одинаковое поведение, палитра проекта"),
        h(
          "p",
          { className: "muted" },
          "Второстепенный текст и состояния проверяются отдельно.",
        ),
        createButton({ label: "Основное действие", variant: "primary" }),
        createStatus({ label: "Ожидает проверки" }),
      );
      const tokens = profile[theme.value];
      scores.replaceChildren();
      for (const [title, foreground, background, role] of [
        ["Основной текст", tokens.text, tokens.surface, "body"],
        ["Второстепенный", tokens.muted, tokens.surface, "label"],
        ["Действие", tokens.onAccent, tokens.accent, "label"],
      ]) {
        const result = evaluateColorPair({
          foreground,
          background,
          fontSize: 16,
          fontWeight: 400,
          role,
        });
        scores.append(
          h(
            "article",
            { className: "rule-item" },
            h("h3", {}, title),
            h(
              "p",
              {},
              `WCAG2: ${result.wcag2.ratio}:1 · AA ${result.wcag2.aa ? "PASS" : "FAIL"}`,
            ),
            h(
              "p",
              {},
              `APCA: Lc ${result.apca.lc} · цель |Lc| ${result.apca.target}`,
            ),
            h(
              "p",
              {},
              `Баллы: ${result.weightedScore}/100 · ${result.verdict}`,
            ),
            h(
              "p",
              { className: "muted" },
              `Barlow,400: ${result.apca.minimumReferenceFontPx}px. Beta font guidance; реальный шрифт требует проверки.`,
            ),
          ),
        );
      }
    };
    select.addEventListener("change", render);
    theme.addEventListener("change", render);
    render();
  } catch (error) {
    if (root.isConnected) location.textContent = error.message;
  }
  await initialResults;
  return dispose;
}
