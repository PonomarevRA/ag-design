import { h } from "./dom.js";
import { createButton } from "./vendor/ag-design/index.js";

/** Group links by the decision they support and keep each catalog identity visible once. */
export function renderRecommendationResults(output, result, query, { onOpenComponent, onOpenChapter, preferChapters = false }) {
  const exact = result.components || [];
  const seen = new Set(exact.map((item) => item.id));
  const alternatives = [];
  for (const item of result.reuseCandidates || []) {
    if (seen.has(item.componentId)) continue;
    seen.add(item.componentId);
    alternatives.push({ ...item, id: item.componentId, title: item.name, summary: "Частично подходит под задачу" });
  }
  for (const item of result.componentCandidates || []) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    alternatives.push(item);
  }
  const chapters = result.knowledgeCandidates || [];
  const styles = result.systemStyles || [];

  output.replaceChildren();
  if (query) {
    output.append(h("h2", {}, "Результаты подбора"), h("p", { className: "muted recommendation-query" }, `Задача: ${query}`));
    if (!exact.length) {
      if (alternatives.length && !preferChapters)
        output.append(h("p", {}, "Точного компонента нет. Уточните название или действие, если варианты ниже не подходят."));
      else if (!alternatives.length && !chapters.length && !styles.length)
        output.append(h("p", {}, "Совпадений не найдено. Попробуйте назвать элемент или описать действие пользователя."));
    }
  }
  resultGroup(output, "Компоненты", exact, onOpenComponent);
  if (preferChapters) resultGroup(output, "Главы дизайн-бука", chapters, onOpenChapter);
  if (preferChapters && alternatives.length) {
    const related = h("details", { className: "detail-disclosure" }, h("summary", {}, "Похожие компоненты"));
    resultGroup(related, "Компоненты для просмотра", alternatives, onOpenComponent);
    output.append(related);
  } else {
    resultGroup(output, "Похожие компоненты", alternatives, onOpenComponent);
  }
  if (!preferChapters) resultGroup(output, "Главы дизайн-бука", chapters, onOpenChapter);

  if (styles.length) {
    const list = h("ul", { className: "recommendation-list" });
    for (const style of styles)
      list.append(h("li", {}, h("strong", {}, style.name), h("p", {}, style.summary)));
    output.append(h("section", { className: "recommendation-group" }, h("h3", {}, "Стили систем"),
      list, h("a", { href: "#styles" }, "Открыть стили систем")));
  }
  if (result.recommendations?.length) {
    output.append(h("details", { className: "detail-disclosure recommendation-reference" },
      h("summary", {}, "Общие правила и источники"), result.recommendations.map(referenceCard)));
  }
}

/** Link each result to the existing detail view and show a short reason to open it. */
function resultGroup(output, title, items, onOpen) {
  if (!items.length) return;
  const list = h("ul", { className: "recommendation-list" });
  for (const item of items.slice(0, 8)) {
    const label = item.name || item.title;
    const action = onOpen
      ? createButton({ label, variant: "quiet", onClick: () => onOpen(item) })
      : h("strong", {}, label);
    list.append(h("li", {}, action, h("p", {}, item.design?.intendedUse || item.summary)));
  }
  output.append(h("section", { className: "recommendation-group", "aria-label": title },
    h("h3", {}, title), list));
}

/** Keep the full advisory text available with its verified external source links. */
function referenceCard(item) {
  const sources = h("ul", { className: "recommendation-sources", "aria-label": "Источники" });
  for (const value of item.sources || []) {
    let url;
    try { url = new URL(value); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password) continue;
    sources.append(h("li", {}, h("a", {
      href: url.href, target: "_blank", rel: "noopener", className: "recommendation-source",
    }, url.hostname.replace(/^www\./, ""))));
  }
  return h("article", { className: "rule-item" }, h("h3", {}, item.title),
    h("p", {}, item.recommendation), sources);
}
