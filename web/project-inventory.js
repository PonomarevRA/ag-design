/** Read-only projections of project records, library ownership and verified source references. */
import { h } from "./dom.js";

/** Keep imported snapshots and separately saved records distinct, including duplicate IDs. */
export function projectOverview(items, libraries) {
  const count = items.filter(item => item.revision).length;
  const rows = items.map(item => {
    const link = h("a", { href: `/?projectBook=${encodeURIComponent(item.projectId)}#project-books` }, item.title);
    const book = item.revision ? `В книге · ${item.componentCount}` : "Без дизайн-бука";
    return h("li", {}, link, h("span", { className: "muted" },
      `${book}  /  Отдельных записей · ${item.registryCount ?? 0}`));
  });
  const external = libraries?.items.filter(item => !item.builtIn);
  const versions = external?.map(item => h("li", {}, h("strong", {}, item.name),
    h("span", { className: "muted" },
      `${item.id} · v${item.activeVersion} · ${item.componentCount} комп. · ${item.enabled ? "Подключена" : "Отключена"}`)));
  return h("section", { className: "project-book-overview", "data-ag-width": "fill", "aria-label": "Учёт компонентов" },
    h("section", { className: "project-book-panel", "data-ag-width": "content" }, h("h2", {}, "Проекты"),
      h("p", {}, `С дизайн-буком · ${count}  /  Без книги · ${items.length - count}`),
      rows.length ? h("ul", {}, rows) : h("p", {}, "Пока нет записей проектов.")),
    h("section", { className: "project-book-panel", "data-ag-width": "content" }, h("h2", {}, "Внешние библиотеки"),
      !external ? h("p", {}, "Сведения о библиотеках недоступны.") :
        versions.length ? h("ul", {}, versions) : h("p", {}, "Нет подключённых библиотек."),
      h("a", { href: "#libraries" }, "Управление библиотеками")));
}

/** A named reference links to a known source book, never to an arbitrary URL. */
export function sourceFacts(component, index) {
  const facts = (component.codeFacts ?? []).map(fact =>
    h("li", {}, h("code", {}, `${fact.path} · ${fact.symbol}`),
      fact.revision ? h("code", { title: fact.revision }, ` · ${fact.revision.slice(0, 12)}`) : " · Редакция не указана",
      fact.evidence && fact.evidence !== component.purpose ? h("p", {}, fact.evidence) : null));
  const links = [];
  for (const tag of component.tags ?? []) {
    if (!tag.startsWith("uses-book-")) continue;
    const id = tag.slice("uses-book-".length);
    const item = index.find(entry => entry.projectId === id && entry.revision);
    links.push(h("p", {}, "Связанная книга · ", item ?
      h("a", { href: `/?projectBook=${encodeURIComponent(id)}#project-books` }, item.title) :
      `${id} · не подключена`));
  }
  return h("div", { className: "project-book-source", "data-ag-width": "fill" }, links,
    facts.length ? h("div", {}, h("strong", {}, "Исходники"), h("ul", {}, facts)) :
      h("p", { className: "muted" }, "Исходники не указаны."));
}

/** Report AG usage separately from review and highlight missing registered source evidence. */
export function coverage(project, records, usage, libraries) {
  const items = [...(project?.components ?? []), ...records];
  const sourced = items.filter(item => item.codeFacts?.some(fact => fact.revision)).length;
  const pending = items.filter(item => item.reviewStatus === "pending").length;
  const approved = items.filter(item => item.reviewStatus === "approved").length;
  const dependencies = new Set();
  for (const item of items) {
    for (const id of item.baseComponentIds) {
      if (id.includes("--")) dependencies.add(id.split("--")[0]);
    }
  }
  const sources = [...dependencies].map(id => {
    const library = libraries?.items.find(entry => entry.id === id);
    if (!libraries) return `${id} · состояние неизвестно`;
    if (!library) return `${id} · отсутствует`;
    return `${library.name} · v${library.activeVersion} · ${library.enabled ? "подключена" : "отключена"}`;
  });
  const entries = usage?.items.map(item => h("li", {},
    h("code", {}, `${item.componentId} · ${item.version}`), " · ", item.location));
  return h("section", { className: "project-book-panel", "data-ag-width": "content" }, h("h3", {}, "Что учтено"),
    h("p", {}, `Исходники с редакцией · ${sourced} из ${items.length}. Ожидают выбора · ${pending}. Согласовано · ${approved}.`),
    h("p", { className: "muted" }, "Учтены переданные записи. Полнота исходников и готовность к интеграции проверяются отдельно."),
    sources.length ? h("ul", {}, sources.map(source => h("li", {}, source))) : null,
    !usage ? h("p", {}, "Сведения об использовании AG недоступны.") :
      usage.total ? h("details", {}, h("summary", {}, `Зарегистрированные использования AG · ${usage.total}`),
        h("ul", {}, entries), usage.hasMore ? h("p", {}, "Показаны первые 50 записей.") : null) :
        h("p", {}, "По этому ID проекта нет записей об использовании AG."));
}
