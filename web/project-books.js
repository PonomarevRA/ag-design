import { get, post } from "./api.js";
import { h } from "./dom.js";
import { renderMediaPanelPreview } from "./media-panel-pilot.js";
import { createButton } from "./vendor/ag-design/index.js";
import { projectBookDiff, readProjectBook } from "./project-book-files.js";

const labels = { added: "Добавлено", changed: "Изменено", removed: "Удалено из новой редакции" };

/** Mount the project index and one project. Writes remain explicit UI actions. */
export async function renderProjectBooks(container, { signal, openBase }) {
  const message = h("p", { role: "status", "aria-live": "polite" });
  const alert = h("p", { role: "alert", hidden: true });
  const preview = h("section", { className: "project-book-panel", hidden: true });
  const detail = h("div", { className: "project-book-detail" });
  const picker = h("input", { type: "file", webkitdirectory: "", id: "project-book-folder" });
  const projects = h("select", { id: "project-book-select" });
  const toolbar = h("div", { className: "project-book-toolbar" },
    h("label", { className: "ag-field" }, h("span", { className: "ag-field__label" }, "Проект"), projects),
    h("label", { className: "ag-field" }, h("span", { className: "ag-field__label" }, "Подключить папку design"), picker));
  container.replaceChildren(h("section", { className: "project-books", "aria-label": "Дизайн-буки проектов" },
    toolbar, message, alert, preview, detail));
  let activeProject = null;
  let activeBookController;
  signal.addEventListener("abort", () => activeBookController?.abort(), { once: true });
  let generation = 0;

  /** Only the newest selection can update this mounted screen. */
  const isCurrent = own => own === generation && !signal.aborted;
  const projectUrl = id => `project-books?projectId=${encodeURIComponent(id)}`;
  const read = id => get(projectUrl(id), { signal });

  function showError(error) {
    if (signal.aborted) return;
    alert.hidden = false;
    alert.textContent = error.message;
  }

  /** Load all bounded index pages so an imported project is selectable even after the first page. */
  async function loadIndex(preferred) {
    const items = [];
    let offset = 0;
    do {
      const page = await get(`project-books?offset=${offset}`, { signal });
      items.push(...page.items);
      offset = page.nextOffset;
    } while (offset !== null);
    if (signal.aborted) return;
    projects.replaceChildren(h("option", { value: "" }, "Выберите проект"),
      ...items.map(item => h("option", { value: item.projectId }, item.title)));
    if (items.some(item => item.projectId === preferred)) projects.value = preferred;
    await showProject(projects.value);
  }

  /** Render the exact selected book and discard responses after another selection. */
  async function showProject(id) {
    const own = ++generation;
    activeBookController?.abort();
    activeBookController = undefined;
    preview.hidden = true;
    preview.replaceChildren();
    alert.hidden = true;
    detail.replaceChildren();
    activeProject = null;
    if (!id) {
      message.textContent = projects.options.length > 1 ? "Выберите дизайн-бук." : "Подключите папку design проекта.";
      return;
    }
    message.textContent = "Открываем дизайн-бук…";
    try {
      const { project } = await read(id);
      if (!isCurrent(own)) return;
      activeProject = project;
      if (!project) {
        message.textContent = "Дизайн-бук проекта недоступен.";
        return;
      }
      message.textContent = `Компонентов: ${project.components.length}. Стилей: ${project.styles.length}.`;
      activeBookController = new AbortController();
      detail.replaceChildren(renderBook(project, { openBase, submit, signal: activeBookController.signal }));
    } catch (error) {
      if (isCurrent(own)) showError(error);
    }
  }

  /** Reuse the normal UI token transport and refresh only the project which initiated the write. */
  async function submit(path, payload, status, button, focusId) {
    const own = generation;
    button.disabled = true;
    alert.hidden = true;
    try {
      await post(`project-books/${path}`, payload);
      if (!isCurrent(own)) return;
      await showProject(payload.projectId);
      if (signal.aborted || activeProject?.projectId !== payload.projectId) return;
      const focus = focusId ? document.getElementById(focusId) : document.getElementById("project-book-delegation");
      if (focus?.tagName === "SUMMARY") focus.parentElement.open = true;
      focus?.focus();
      message.textContent = status;
    } catch (error) {
      if (isCurrent(own)) {
        if (error.message.includes("409")) {
          await showProject(payload.projectId);
          if (activeProject?.projectId === payload.projectId) showError(new Error("Дизайн-бук изменился. Проверьте новую редакцию."));
        } else showError(error);
      }
    } finally {
      button.disabled = false;
    }
  }

  /** Preview the change set before replacing the local book snapshot. */
  async function prepareImport() {
    const own = ++generation;
    const files = Array.from(picker.files);
    picker.value = "";
    if (!files.length) return;
    preview.hidden = true;
    alert.hidden = true;
    try {
      const book = await readProjectBook(files);
      const { project } = await read(book.projectId);
      if (!isCurrent(own)) return;
      const changes = projectBookDiff(project, book);
      const apply = createButton({ label: "Подключить редакцию", onClick: async () => {
        apply.disabled = true;
        try {
          await post("project-books/import", { book, expectedRevision: project?.revision ?? null });
          if (isCurrent(own)) await loadIndex(book.projectId);
        } catch (error) {
          if (isCurrent(own)) showError(error.message.includes("409") ?
            new Error("Редакция изменилась. Выберите папку design заново, чтобы сверить изменения.") : error);
        } finally {
          apply.disabled = false;
        }
      }});
      const cancel = createButton({ label: "Отмена", variant: "quiet", onClick: () => {
        preview.hidden = true;
        preview.replaceChildren();
        picker.focus();
      }});
      preview.replaceChildren(h("h2", {}, book.title),
        project && project.title !== book.title ? h("p", {}, `Название изменится с «${project.title}».`) : null,
        changes.length ? h("ul", {}, changes.map(item => h("li", {},
          `${labels[item.change]} · ${item.kind === "components" ? "компонент" : "стиль"} · ${item.id}`))) :
          h("p", {}, "Компоненты и стили совпадают с подключённой редакцией."),
        h("div", { className: "project-book-actions" }, apply, cancel));
      preview.hidden = false;
      apply.focus();
    } catch (error) {
      if (isCurrent(own)) showError(error);
    }
  }

  projects.addEventListener("change", () => void showProject(projects.value), { signal });
  picker.addEventListener("change", () => void prepareImport(), { signal });
  const route = new URLSearchParams(window.location.search);
  await loadIndex(route.get("projectBook"));
  const requestedComponent = route.get("projectComponent");
  if (requestedComponent && !signal.aborted) {
    const summary = document.getElementById(`project-book-component-${requestedComponent}`);
    if (summary && detail.contains(summary)) {
      summary.parentElement.open = true;
      summary.focus();
    }
  }
}

/** Show local component definitions, color sources and one project-level delegation control. */
function renderBook(project, actions) {
  const cards = h("section", { className: "project-book-panel", "aria-label": "Компоненты проекта" },
    h("h3", {}, "Компоненты"),
    ...project.components.map(component => renderComponent(project, component, actions)));
  const identity = h("div", {},
    h("h2", {}, project.title),
    h("p", { className: "muted" }, `Редакция ${project.revision.slice(0, 8)}`));
  const styles = h("section", { className: "project-book-panel", "aria-label": "Стили проекта" },
    h("h3", {}, "Стили и цветовые схемы"),
    ...(project.styles.length ? project.styles.map(renderStyle) : [h("p", {}, "Стили не объявлены.")]));
  return h("div", { className: "project-book-detail" }, identity, renderDelegation(project, actions.submit), cards, styles);
}

/** User grants agent choice in two steps and can revoke it immediately. */
function renderDelegation(project, submit) {
  const block = h("section", { className: "project-book-panel", "aria-label": "Режим согласования" },
    h("h3", {}, "Режим согласования"),
    h("p", {}, project.agentDelegation ? "Агентам разрешено выбирать варианты для этого проекта." :
      "Пользователь утверждает вариант перед сборкой интерфейса."));
  const request = enabled => {
    const button = createButton({ label: enabled ? "Подтвердить делегирование" : "Отозвать делегирование",
      onClick: () => void submit("delegate", { projectId: project.projectId, enabled },
        enabled ? "Делегирование включено." : "Делегирование отозвано.", button) });
    return button;
  };
  if (project.agentDelegation) {
    const revoke = request(false);
    revoke.id = "project-book-delegation";
    block.append(revoke);
  } else {
    const enable = createButton({ label: "Делегировать агентам", onClick: () => {
      const confirm = request(true);
      const cancel = createButton({ label: "Отмена", variant: "quiet", onClick: () => {
        block.replaceChild(enable, confirmation);
        enable.focus();
      }});
      const confirmation = h("div", {}, h("p", {}, "Агенты смогут выбрать A, B или C для всех ревью этого проекта без отдельного подтверждения."),
        h("div", { className: "project-book-actions" }, confirm, cancel));
      block.replaceChild(confirmation, enable);
      confirm.focus();
    }});
    enable.id = "project-book-delegation";
    block.append(enable);
  }
  return block;
}

/** Pair a fixed review image with the installed live fixture when the book explicitly references it. */
function renderVariant(project, component, variant, { submit, focusId, liveExample, signal }) {
  const id = variant.id.toUpperCase();
  const selected = variant.id === component.approval?.variant && component.approval.origin === "user";
  const image = h("img", {
    src: `data:image/webp;base64,${variant.preview}`,
    alt: `Вариант ${id}. ${variant.label}`,
    loading: liveExample ? "eager" : "lazy",
  });
  const choose = createButton({
    label: selected ? `Утверждён ${id}` : `Утвердить ${id}`,
    onClick: () => void submit("review", {
      projectId: project.projectId, componentId: component.id,
      variantId: variant.id, expectedRevision: project.revision,
    }, `Вариант ${id} утверждён.`, choose, focusId),
  });
  // The persisted review still confirms the same revision and its fixed visual evidence.
  const updateApproval = () => { choose.disabled = image.naturalWidth === 0 || selected; };
  image.addEventListener("load", updateApproval, { once: true });
  image.addEventListener("error", updateApproval, { once: true });
  updateApproval();
  const caption = h("figcaption", {}, `${id} · ${variant.label}`);
  if (!liveExample) return h("figure", { className: "project-book-variant" }, image, caption, choose);

  const snapshot = h("details", { className: "project-book-snapshot" },
    h("summary", {}, "Снимок для согласования"), image);
  let demo;
  try {
    demo = renderMediaPanelPreview(variant.id, { signal });
  } catch {
    snapshot.open = true;
    demo = h("p", { role: "status" }, "Живой пример недоступен. Открыт сохранённый снимок.");
  }
  return h("figure", { className: "project-book-variant project-book-variant--live" },
    caption, demo, h("div", { className: "project-book-actions" }, choose, snapshot));
}

/** Show component guidance and its revision-bound review. */
function renderComponent(project, component, { openBase, submit, signal }) {
  const focusId = `project-book-component-${component.id}`;
  const approval = component.approval;
  let status = component.variants.length ? "Ожидает выбора A/B/C" : "Документация компонента";
  if (approval) {
    const origin = approval.origin === "user" ? "утверждён пользователем" : "выбран агентом";
    status = `Вариант ${approval.variant.toUpperCase()} · ${origin}`;
  }
  const bases = component.baseComponentIds.map(openBase);
  const liveExample = project.projectId === "ag-media-panel-pilot" &&
    component.id === "analysis-toolbar" && component.liveExample === "ag-media-panel-v1";
  const variants = component.variants.map(variant =>
    renderVariant(project, component, variant, { submit, focusId, liveExample, signal }));
  return h("details", { className: "project-book-component", open: liveExample },
    h("summary", { id: focusId }, component.title, h("small", { className: "muted" }, status)),
    h("p", {}, component.purpose),
    component.description ? h("p", { className: "project-book-description" }, component.description) : null,
    component.states.length ? h("p", {}, `Состояния · ${component.states.join(", ")}`) : null,
    component.locations.length ? h("ul", {}, component.locations.map(path => h("li", {}, h("code", {}, path)))) : null,
    bases.length ? h("div", { className: "project-book-actions", "aria-label": "Базовые компоненты AG Design" }, bases) : null,
    component.notes ? h("p", { className: "muted" }, component.notes) : null,
    variants.length ? h("div", {
      className: liveExample ? "project-book-variants project-book-variants--live" : "project-book-variants",
    }, variants) : null);
}

/** Show declared role, actual color and source path as readable evidence. */
function renderStyle(style) {
  return h("details", { className: "project-book-component" },
    h("summary", {}, style.title), style.description ? h("p", {}, style.description) : null,
    style.source ? h("p", {}, h("code", {}, style.source)) : null,
    h("ul", { className: "project-book-colors" }, Object.entries(style.tokens).map(([token, color]) => {
      const swatch = h("span", { className: "project-book-swatch", "aria-hidden": "true" });
      swatch.style.backgroundColor = color;
      return h("li", {}, swatch, h("code", {}, token), h("code", {}, color));
    })));
}
