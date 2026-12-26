import { get } from "./api.js";
import { h } from "./dom.js";
import { preview } from "./previews.js";

const content = document.querySelector("#mobile-preview-content");

/** Resolve one catalog component and mount it under its own responsive viewport and palette. */
async function mountPreview() {
  const params = new URLSearchParams(location.search);
  const id = params.get("id") || "";
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  try {
    if (!/^[a-z][a-z0-9._-]{0,79}$/.test(id))
      throw new Error("Missing component");
    const [item, profiles] = await Promise.all([
      get(`components/${id}`),
      get("profiles"),
    ]);
    if (item.libraryId || !item.platforms.includes("web"))
      throw new Error("Unsupported component");
    const palette = profiles.items.find(
      ({ id }) => id === params.get("palette"),
    );
    const sample = preview(item.id, palette?.id, palette, item);
    document.title = `${item.name} · Мобильное превью`;
    content.replaceChildren(sample.element);
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) sample.dispose();
    });
  } catch {
    content.replaceChildren(
      h("p", { role: "status" }, "Компонент не удалось открыть."),
    );
  } finally {
    content.removeAttribute("aria-busy");
  }
}

document.addEventListener("keydown", (event) => {
  // A component may already own Escape, including native dialogs and browser popovers.
  if (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    !document.querySelector("dialog[open], :popover-open") &&
    parent !== window
  ) {
    parent.postMessage("ag-design:close-mobile-preview", location.origin);
  }
});
mountPreview();
