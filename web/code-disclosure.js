import { h } from "./dom.js";
import { bindTooltip, createButton } from "./vendor/ag-design/index.js";

let panelSequence = 0;

/** Draw a fixed-size code symbol inside the icon button even when the host enlarges text. */
function codeGlyph() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", "M7 6L2 12L7 18 M16 6L22 12L16 18 M14 3L10 21");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2");
  svg.append(path);
  return svg;
}

/**
 * Own the keyboard interaction and copy feedback for one literal snippet.
 * @param {string} label Accessible name identifying the current component or variant.
 * @returns {object} Trigger and panel nodes, a text updater and a tooltip disposer.
 */
export function createCodeDisclosure(label) {
  const panelId = `media-panel-code-${++panelSequence}`;
  const code = h("code");
  const pre = h(
    "pre",
    { tabindex: 0, "aria-label": "Код подключения" },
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
  opener.querySelector(".ag-button__icon").replaceChildren(codeGlyph());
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
    update(snippet) {
      code.textContent = snippet;
      message.hidden = true;
    },
  };
}
