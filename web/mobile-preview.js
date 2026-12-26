import {
  applyControlGeometry,
  createButton,
  createPopup,
} from "./vendor/ag-design/index.js";
import { h } from "./dom.js";

const widths = [320, 390, 430];

/** Open one live same-origin viewport and return its teardown to the component detail owner. */
export function openMobilePreview({ item, palette, theme, trigger }) {
  const url = new URL("/mobile-preview.html", location.href);
  url.search = new URLSearchParams({ id: item.id, palette, theme });
  const frame = h("iframe", {
    title: `Интерактивный пример · ${item.name}`,
    src: url.href,
  });
  const size = h("output", { className: "mobile-preview__width" });
  const select = h(
    "select",
    { className: "ag-input" },
    widths.map((width) => h("option", { value: width }, `${width} px`)),
  );
  const device = h("div", { className: "mobile-preview__device" }, frame);
  const body = h(
    "div",
    { className: "mobile-preview__layout" },
    h(
      "div",
      { className: "mobile-preview__controls" },
      h("label", {}, "Ширина", select),
      size,
    ),
    device,
  );
  const dialog = createPopup({
    id: "component-mobile-preview",
    title: item.name,
    content: body,
  });
  dialog.classList.add("mobile-preview");
  const closeButton = dialog.querySelector(".ag-popup__header button");
  applyControlGeometry(closeButton, { density: "touch" });
  closeButton.style.minWidth = closeButton.style.minHeight;
  closeButton.autofocus = true;

  /** Resize the live viewport without reloading or resetting the sample. */
  function resize() {
    device.style.setProperty("--preview-width", `${select.value}px`);
  }

  const observer = new ResizeObserver(([entry]) => {
    const actual = Math.round(entry.contentRect.width);
    size.value = actual === Number(select.value) ? "" : `Доступно ${actual} px`;
  });

  /** Dismiss the entire phone only if the preview document has no local Escape action. */
  function handleEscape(event) {
    if (
      event.origin === location.origin &&
      event.source === frame.contentWindow &&
      event.data === "ag-design:close-mobile-preview"
    )
      dialog.close();
  }

  /** Tear down the iframe and observers on both user dismissal and parent detail disposal. */
  function dispose() {
    if (!dialog.isConnected) return;
    observer.disconnect();
    select.removeEventListener("change", resize);
    window.removeEventListener("message", handleEscape);
    dialog.removeEventListener("close", dispose);
    dialog.close();
    dialog.remove();
    if (trigger.isConnected && trigger.closest("dialog")?.open) trigger.focus();
  }

  select.value = "390";
  select.addEventListener("change", resize);
  resize();
  observer.observe(frame);
  dialog.addEventListener("close", dispose);
  window.addEventListener("message", handleEscape);
  document.body.append(dialog);
  dialog.showModal();
  return dispose;
}

/** Provide the mobile viewport for built-in web components supported by the detail renderer. */
export function mobilePreviewButton(item, presentation, theme, onOpen) {
  const button = createButton({
    label: "Мобильное превью",
    onClick: () => {
      const { palette } = presentation();
      onOpen(
        openMobilePreview({ item, palette, theme: theme(), trigger: button }),
      );
    },
  });
  return button;
}
