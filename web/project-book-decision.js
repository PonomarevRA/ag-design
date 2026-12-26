import { post } from "./api.js";
import { h } from "./dom.js";
import { createButton } from "./vendor/ag-design/index.js";

/**
 * Offer a journal draft independently of an already persisted visual selection.
 * @param {object} project Current project snapshot.
 * @param {object} component Reviewed declaration including its dependency key.
 * @param {AbortSignal} signal Invalidates the offer when its book is replaced.
 * @returns {HTMLElement} A dismissible proposal. No request is sent on dismissal.
 */
export function decisionOffer(project, component, signal) {
  const variantId = component.approval.variant;
  const note = h("input", { className: "ag-input", maxlength: 1024 });
  const field = h("label", { className: "ag-field" },
    h("span", { className: "ag-field__label" }, "Причина выбора (необязательно)"), note);
  const result = h("p", { role: "status", tabindex: "-1" });
  const save = createButton({ label: "Сохранить черновик", onClick: () => void submit() });
  const dismiss = createButton({ label: "Не сохранять", variant: "quiet", onClick: () => {
    result.textContent = "Выбор варианта сохранён.";
    offer.replaceChildren(result);
    result.focus();
  } });
  const offer = h("section", { className: "project-book-panel", "aria-label": "Предложение для журнала" },
    h("strong", {}, `Сохранить решение для варианта ${variantId.toUpperCase()}?`),
    h("p", {}, "В журнал попадут описание и ссылки. Другие проекты увидят решение в поиске после принятия."),
    field, h("div", { className: "project-book-actions" }, save, dismiss), result);
  return offer;

  /** Send only the choice identity and optional note. Preserve the selection on error or retry. */
  async function submit() {
    setBusy(true);
    result.textContent = "Проверяем выбор…";
    try {
      const receipt = await post("project-books/decision-draft", {
        projectId: project.projectId, componentId: component.id, variantId,
        expectedRevision: project.revision, expectedReviewKey: component.reviewKey,
        rationale: note.value.trim(),
      });
      if (signal.aborted) return;
      const params = new URLSearchParams({ decisionProject: receipt.projectId, decisionId: receipt.decisionId });
      const link = h("a", { href: `/?${params}#usage` }, "Открыть в журнале");
      result.textContent = receipt.created ? "Черновик сохранён. " : "У этого выбора уже есть запись. ";
      result.append(link);
      offer.replaceChildren(result);
      link.focus();
    } catch (error) {
      if (signal.aborted) return;
      result.textContent = error.message.includes("409")
        ? "Не удалось сохранить черновик. Откройте проект заново и проверьте выбор."
        : "Не удалось подтвердить сохранение черновика. Попробуйте ещё раз.";
      setBusy(false);
      result.focus();
    }
  }

  /** Prevent concurrent choices while a draft request is outstanding. */
  function setBusy(busy) {
    for (const field of [save, dismiss, note]) field.disabled = busy;
  }
}
