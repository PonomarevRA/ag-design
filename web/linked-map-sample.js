import {
  createButton,
  createLinkedMapWorkspace,
  createStatus,
  createWorkspaceShell,
} from "./vendor/ag-design/index.js";
import { h } from "./dom.js";

const yards = [
  {
    id: "RT-14",
    label: ["Северный терминал", "North terminal"],
    status: ["В пути", "In transit"],
    tone: "accent",
    x: 30,
    y: 26,
    eta: "15:40",
    distance: "4,8",
  },
  {
    id: "RT-32",
    label: ["Речной склад", "Riverside warehouse"],
    status: ["На разгрузке", "Unloading"],
    tone: "neutral",
    x: 64,
    y: 49,
    eta: "16:05",
    distance: "7,2",
  },
  {
    id: "RT-58",
    label: ["Южный пункт", "South depot"],
    status: ["Доставлено", "Delivered"],
    tone: "success",
    x: 43,
    y: 78,
    eta: "15:15",
    distance: "3,6",
  },
];
const routes = [
  "M 18 57 L 18 35 L 30 26",
  "M 18 57 H 36 L 49 49 H 64",
  "M 18 57 H 28 V 69 H 43 V 78",
];

/** Build decorative map geometry in the SVG namespace. */
function svg(tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  return node;
}

/** Demonstrate the provider boundary with a fictional map and native marker buttons. */
function mountMap({ select, signal }, records, label) {
  const element = h("div", {
    className: "linked-map-sample__map",
    role: "group",
    "aria-label": label,
  });
  const geometry = svg("svg", {
    viewBox: "0 0 100 100",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  geometry.append(
    svg("path", {
      class: "linked-map-sample__river",
      d: "M 68 -5 L 58 13 L 65 29 L 78 36 L 80 53 L 74 66 L 83 79 L 95 82 L 106 93",
    }),
    svg("path", {
      class: "linked-map-sample__streets",
      d: "M 8 0 V 100 M 18 0 V 100 M 28 0 V 100 M 43 0 V 100 M 54 0 V 100 M 0 15 H 59 M 0 35 H 65 M 0 49 H 71 M 0 69 H 72 M 0 86 H 100 M 87 0 V 65 M 93 0 V 75",
    }),
  );
  const layers = records.map((record, index) => {
    const path = svg("path", {
      class: "linked-map-sample__route",
      d: routes[index],
    });
    geometry.append(path);
    const marker = createButton({
      document,
      label: record.id,
      density: "compact",
      variant: "quiet",
    });
    marker.classList.add("linked-map-sample__marker");
    marker.dataset.markerId = record.id;
    marker.setAttribute("aria-label", `${record.id} · ${record.label}`);
    marker.style.left = `${record.x}%`;
    marker.style.top = `${record.y}%`;
    marker.addEventListener("click", () => select(record.id), { signal });
    return { id: record.id, path, marker };
  });
  geometry.append(
    svg("circle", {
      class: "linked-map-sample__origin",
      cx: "18",
      cy: "57",
      r: "1.5",
    }),
  );
  element.append(geometry, ...layers.map((layer) => layer.marker));
  return {
    element,
    update({ selectedId }) {
      for (const { id, marker, path } of layers) {
        const current = id === selectedId;
        marker.toggleAttribute("data-active", current);
        if (current) marker.setAttribute("aria-current", "true");
        else marker.removeAttribute("aria-current");
        path.classList.toggle("is-active", current);
      }
    },
  };
}

/** Announce the selected route and render its latest status and measurements. */
function mountDetails(empty, eta, distance) {
  const element = h("div", {
    className: "linked-map-sample__details",
    "aria-live": "polite",
  });
  return {
    element,
    update({ selected }) {
      if (!selected) {
        element.textContent = empty;
        return;
      }
      element.replaceChildren(
        h(
          "strong",
          { "data-selected-record": selected.id },
          `${selected.id} · ${selected.label}`,
        ),
        createStatus({ document, label: selected.status, tone: selected.tone }),
        h(
          "dl",
          {},
          h("dt", {}, eta),
          h("dd", {}, selected.eta),
          h("dt", {}, distance),
          h("dd", {}, selected.distance),
        ),
      );
    },
  };
}

/** The dispatcher extension supplies one descriptor. The shell owns its navigation and lifetime. */
export function buildLinkedMapSample() {
  const ru = /^ru(?:-|$)/i.test(document.documentElement.lang || "ru");
  const tr = (russian, english) => (ru ? russian : english);
  const records = yards.map((yard) => ({
    ...yard,
    label: tr(...yard.label),
    status: tr(...yard.status),
    distance: ru
      ? `${yard.distance} км`
      : `${yard.distance.replace(",", ".")} km`,
  }));
  const shell = createWorkspaceShell({ document });
  shell.register({
    id: "overview",
    label: tr("Обзор", "Overview"),
    mount: () => ({
      element: h(
        "p",
        { className: "linked-map-sample__overview" },
        tr("3 маршрута · 1 доставлен", "3 routes · 1 delivered"),
      ),
    }),
  });
  let selectedId = records[0].id;
  shell.register({
    id: "fleet.dispatch",
    label: tr("Диспетчерская", "Dispatch"),
    mount: () =>
      createLinkedMapWorkspace({
        document,
        items: records,
        selectedId,
        labels: { list: tr("Маршруты", "Routes") },
        mountMap: (context) =>
          mountMap(
            context,
            records,
            tr("Учебная карта маршрутов", "Sample route map"),
          ),
        mountDetails: () =>
          mountDetails(
            tr("Выберите маршрут", "Choose a route"),
            tr("Прибытие", "Arrival"),
            tr("Расстояние", "Distance"),
          ),
        onSelect: (change) => {
          selectedId = change.id;
        },
      }),
  });
  shell.show("fleet.dispatch");
  shell.element.classList.add("linked-map-sample");
  shell.element.dataset.agComponent = "linked-map-workspace";
  return {
    element: shell.element,
    dispose: shell.dispose,
    interact: () => {
      shell.show("overview");
      shell.show("fleet.dispatch");
      const next = records.find((record) => record.id !== selectedId).id;
      shell.element.querySelector(`[data-marker-id="${next}"]`).click();
    },
  };
}
