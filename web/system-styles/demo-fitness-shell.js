import { createMobileNavigation } from "../vendor/ag-design/mobile-navigation.js";

/** Give the fitness demo a phone-sized application shell while preserving its native routes and data controls. */
export function mountFitnessShell({ document: doc, main, heading, title }) {
  const scroll = doc.createElement("div");
  scroll.className = "fitness-app-content";
  for (const child of [...main.children]) {
    if (child !== heading) scroll.append(child);
  }
  main.append(scroll);
  const nav = heading.querySelector(".demo-system-nav");
  nav.hidden = true;
  heading.querySelector(".demo-breadcrumb").textContent = "CORAL PULSE";
  heading.querySelector(".demo-local-badge").hidden = true;
  heading.querySelector(".demo-muted").hidden = true;
  const navigation = createMobileNavigation({
    document: doc,
    label: "Дополнительная навигация Coral Pulse",
    variant: "sheet",
    swipeToClose: true,
    items: [
      { id: "settings", href: "#demo-settings", label: "Настройки" },
      { id: "components", href: "#demo-components", label: "Компоненты AG" },
      { id: "styles", href: "/#styles", label: "Все стили ↗" },
    ],
  });
  navigation.element.classList.add("demo-mobile-nav", "fitness-header-actions");
  const notice = doc.createElement("p");
  notice.className = "fitness-menu-note";
  notice.textContent =
    "Локальное демо. Данные синтетические; устройства и сервисы не подключены.";
  navigation.element.querySelector(".ag-popup__body").append(notice);
  heading.append(navigation.element);
  const tabs = doc.createElement("nav");
  tabs.className = "fitness-app-tabs";
  tabs.setAttribute("aria-label", "Разделы Coral Pulse");
  const destinations = [
    [
      "#activities-title",
      "Обзор",
      ["M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"],
    ],
    ["#today-title", "Активность", ["M3 12h4l3-7 4 14 3-7h4"]],
    ["#progress-title", "Прогресс", ["M3 18l7-7 4 4 7-10 M15 5h6v6"]],
    ["#demo-records", "Журнал", ["M5 3h14v18H5z M9 7h6 M9 11h6 M9 15h4"]],
  ];
  for (const [href, label, paths] of destinations) {
    const link = doc.createElement("a");
    link.href = href;
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const data of paths) {
      const path = doc.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", data);
      svg.append(path);
    }
    const text = doc.createElement("span");
    text.textContent = label;
    link.append(svg, text);
    tabs.append(link);
  }
  main.append(tabs);
  /** Keep one current destination and restart the inner viewport only on an explicit route change. */
  function update(hash, view, focus) {
    const destination =
      view === "records"
        ? "#demo-records"
        : hash === "#today-title" || hash === "#progress-title"
          ? hash
          : "#activities-title";
    const names = {
      "#activities-title": "Обзор",
      "#today-title": "Активность",
      "#progress-title": "Прогресс",
      "#demo-records": "Журнал тренировок",
    };
    title.textContent =
      view === "settings"
        ? "Настройки"
        : view === "components"
          ? "Компоненты AG"
          : names[destination];
    for (const link of tabs.querySelectorAll("a")) {
      if ((view === "work" || view === "records") && link.hash === destination)
        link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    navigation.setCurrent(view);
    if (focus) {
      navigation.close();
      scroll.scrollTop = 0;
    }
  }
  return { update, dispose: navigation.dispose };
}
