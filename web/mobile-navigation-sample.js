import {
  createChoiceChips,
  createMobileNavigation,
} from "./vendor/ag-design/index.js";
import { h } from "./dom.js";

const variants = [
  { value: "disclosure", label: "Раскрытие" },
  { value: "drawer", label: "Боковая панель" },
  { value: "sheet", label: "Нижняя панель" },
];
const pages = [
  {
    id: "today",
    label: "Сегодня",
    text: "Продолжите занятие с того места, где остановились.",
  },
  {
    id: "courses",
    label: "Мои курсы",
    text: "Найдите сохранённые занятия и материалы.",
  },
  {
    id: "progress",
    label: "Прогресс обучения",
    text: "Здесь собраны завершённые темы и результаты.",
  },
];

/** Compare three menu surfaces against the same destinations and keep the selected page between variants. */
export function buildMobileNavigationSample() {
  const host = h("div", { className: "mobile-nav-sample__control" });
  const heading = h("h3", { tabindex: "-1" });
  const copy = h("p");
  let current = pages[0];
  let menu;

  /** Render the selected demo destination while leaving navigation state with the sample host. */
  function renderPage() {
    menu.setCurrent(current.id);
    heading.textContent = current.label;
    copy.textContent = current.text;
  }

  /** Replace only the menu surface, preserving the sample's current route and the variant selector. */
  function mountMenu(variant) {
    menu?.dispose();
    menu = createMobileNavigation({
      variant,
      swipeToClose: variant === "sheet",
      currentId: current.id,
      items: pages.map(({ id, label }) => ({
        id,
        label,
        href: `#mobile-demo-${id}`,
      })),
    });
    host.replaceChildren(menu.element);
    renderPage();
  }

  /** Route ordinary activations inside the mock app and focus the destination heading. */
  function navigate(event) {
    const link = event.target.closest("a");
    if (
      !link ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const page = pages.find(({ id }) => link.hash === `#mobile-demo-${id}`);
    if (!page) return;
    event.preventDefault();
    current = page;
    renderPage();
    heading.focus();
  }

  const choice = createChoiceChips({
    label: "Вариант меню",
    value: variants[0].value,
    options: variants,
    onChange: mountMenu,
  });
  const element = h(
    "div",
    {
      className: "mobile-nav-sample",
      "data-ag-component": "mobile-navigation",
    },
    choice.element,
    h(
      "div",
      { className: "mobile-nav-sample__screen" },
      h(
        "div",
        { className: "mobile-nav-sample__header" },
        h("strong", {}, "Обучение"),
        host,
      ),
      h("div", { className: "mobile-nav-sample__content" }, heading, copy),
    ),
  );
  mountMenu(choice.value);
  host.addEventListener("click", navigate);
  return {
    element,
    interact: () => host.querySelector("button").click(),
    /** Remove the host route listener and dispose both independently owned controls. */
    dispose() {
      host.removeEventListener("click", navigate);
      menu.dispose();
      choice.dispose();
    },
  };
}
