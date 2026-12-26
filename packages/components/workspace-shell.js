import { createButton } from "./primitives.js";
import { copyFor, item, recordId } from "./run-dom.js";

const en = { navigation: "Workspaces", empty: "Choose a workspace" };
const ru = { navigation: "Рабочие области", empty: "Выберите рабочую область" };

/** Register trusted host-provided workspaces in one navigation and content slot. */
export function createWorkspaceShell({
  document = globalThis.document,
  labels,
  onChange,
  onError,
} = {}) {
  const copy = copyFor(document, en, ru, labels);
  const element = item(document, "div", "ag-workspace-shell");
  const layout = item(document, "div", "ag-workspace-shell__layout");
  const nav = item(document, "nav", "ag-workspace-shell__nav");
  nav.setAttribute("aria-label", copy.navigation);
  nav.tabIndex = -1;
  const content = item(document, "div", "ag-workspace-shell__content");
  content.append(item(document, "p", "ag-workspace-shell__empty", copy.empty));
  layout.append(nav, content);
  element.append(layout);
  const entries = new Map();
  let active = null;
  let disposed = false;

  /** A failed workspace can report its error without breaking navigation. */
  function report(error, id) {
    if (onError) onError(error, id);
    else throw error;
  }

  /** Abort asynchronous work before releasing workspace-owned resources. */
  function release(workspace) {
    if (!workspace) return;
    workspace.controller.abort();
    try {
      workspace.view.dispose?.();
    } catch (error) {
      report(error, workspace.id);
    }
  }

  /** Mount the destination first so a mount failure leaves the current view usable. */
  function show(id) {
    const entry = entries.get(id);
    if (disposed || !entry) return false;
    if (active?.id === id) return true;
    const controller = new (
      document.defaultView?.AbortController ?? AbortController
    )();
    let view;
    try {
      view = entry.mount({ document, signal: controller.signal });
      if (
        !(view?.element instanceof document.defaultView.HTMLElement) ||
        view.element.parentNode ||
        view.element.contains(content)
      )
        throw new TypeError(
          "Mount must return a detached HTMLElement from the shell document",
        );
    } catch (error) {
      controller.abort();
      report(error, id);
      return false;
    }
    const previous = active;
    const moveFocus = content.contains(document.activeElement);
    entries.get(previous?.id)?.button.removeAttribute("aria-current");
    active = { id, view, controller };
    entry.button.setAttribute("aria-current", "true");
    content.replaceChildren(view.element);
    if (moveFocus) entry.button.focus();
    release(previous);
    onChange?.(id);
    return true;
  }

  /** Register one descriptor and return its idempotent removal callback. */
  function register({ id, label, mount }) {
    if (disposed) throw new Error("Workspace shell is disposed");
    recordId(id);
    if (
      typeof label !== "string" ||
      !label.trim() ||
      typeof mount !== "function"
    )
      throw new TypeError("Workspace label and mount are required");
    if (entries.has(id)) throw new TypeError("Duplicate workspace ID");
    const button = createButton({
      document,
      label,
      density: "compact",
      variant: "quiet",
      onClick: () => {
        if (entries.get(id) === entry) show(id);
      },
    });
    button.dataset.workspaceId = id;
    const entry = { button, mount };
    entries.set(id, entry);
    nav.append(button);
    return () => {
      if (entries.get(id) !== entry) return;
      const moveFocus =
        button === document.activeElement ||
        (active?.id === id && content.contains(document.activeElement));
      entries.delete(id);
      button.remove();
      if (active?.id === id) {
        const previous = active;
        active = null;
        content.replaceChildren(
          item(document, "p", "ag-workspace-shell__empty", copy.empty),
        );
        const fallback = entries.keys().next().value;
        try {
          if ((fallback === undefined || !show(fallback)) && !active)
            onChange?.(null);
        } finally {
          if (moveFocus)
            (entries.get(active?.id ?? fallback)?.button ?? nav).focus();
          release(previous);
        }
      }
    };
  }

  /** Close the active area and detach all navigation on shell removal. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    const previous = active;
    active = null;
    entries.clear();
    element.replaceChildren();
    release(previous);
  }

  return {
    element,
    register,
    show,
    dispose,
    get activeId() {
      return active?.id ?? null;
    },
  };
}
