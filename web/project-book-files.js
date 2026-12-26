const schemaVersion = "ag-design/project-book-v1";
const maxBookBytes = 1900000;
const maxImageBytes = 131072;
const componentFile = /^design\/components\/([a-z][a-z0-9._-]{0,79})\/component\.json$/;
const previewFile = /^design\/components\/[a-z][a-z0-9._-]{0,79}\/variants\/[abc]\.webp$/;

/** Read authored metadata only from the selected design directory. */
export async function readProjectBook(files) {
  const paths = new Map();
  let size = 0;
  for (const file of files) {
    const path = file.webkitRelativePath;
    if (path !== "design/book.json" && path !== "design/styles/styles.json" &&
        !componentFile.test(path) && !previewFile.test(path) &&
        !/^design\/components\/[a-z][a-z0-9._-]{0,79}\/README\.md$/.test(path)) continue;
    size += previewFile.test(path) ? Math.ceil(file.size / 3) * 4 : file.size;
    if (size > maxBookBytes || paths.has(path)) throw new Error("Слишком большой дизайн-бук или повторяющиеся файлы.");
    paths.set(path, file);
  }
  const manifest = paths.get("design/book.json");
  const palette = paths.get("design/styles/styles.json");
  if (!manifest || !palette) throw new Error("Выберите папку design с book.json и styles/styles.json.");
  const metadata = await readJson(manifest);
  if (metadata?.schemaVersion !== schemaVersion || !/^[a-z][a-z0-9._-]{0,79}$/.test(metadata.projectId ?? "")) {
    throw new Error("Проверьте схему и projectId в design/book.json.");
  }
  const components = [];
  for (const [path, file] of paths) {
    const match = componentFile.exec(path);
    if (!match) continue;
    if (components.length === 64) throw new Error("В одном дизайн-буке можно подключить до 64 компонентов.");
    const id = match[1];
    const definition = await readJson(file);
    if (definition?.id !== id) throw new Error(`ID компонента должен совпадать с именем папки: ${id}.`);
    const readme = paths.get(`design/components/${id}/README.md`);
    if (readme) definition.description = await readme.text();
    if (definition.variants !== undefined) definition.variants = await attachVariantPreviews(definition.variants, paths, id);
    components.push(definition);
  }
  const styles = await readJson(palette);
  if (!components.length || !Array.isArray(styles)) throw new Error("Нужен хотя бы один компонент и список стилей.");
  return { ...metadata, components, styles };
}

/** Attach only the fixed local A/B/C images from this component's folder. */
async function attachVariantPreviews(variants, paths, componentId) {
  if (!Array.isArray(variants) || variants.map(item => item?.id).join(",") !== "a,b,c") {
    throw new Error(`Укажите варианты A, B и C для ${componentId}.`);
  }
  return Promise.all(variants.map(async ({ id, label }) => {
    const file = paths.get(`design/components/${componentId}/variants/${id}.webp`);
    if (!file || file.size > maxImageBytes) throw new Error(`Нужен WebP до 128 КиБ для ${componentId}/${id}.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return { id, label, preview: btoa(binary) };
  }));
}

/** Report malformed authored files by name without rendering their contents. */
async function readJson(file) {
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error(`Не удалось прочитать JSON: ${file.webkitRelativePath}.`);
  }
}

/** Compare stable definitions and omit defaults supplied by storage. */
function signature(entry) {
  const def = { ...entry };
  for (const key of ["approval", "previousChoice", "reviewKey", "reviewRevision", "baseChecks",
    "reviewStatus", "readyForIntegration"]) delete def[key];
  for (const key of Object.keys(def).sort()) {
    if (def[key] === "" || Array.isArray(def[key]) && !def[key].length) delete def[key];
  }
  if (def.tokens) {
    def.tokens = Object.fromEntries(Object.entries(def.tokens).sort().map(([id, color]) => [id, String(color).toUpperCase()]));
  }
  return JSON.stringify(Object.fromEntries(Object.entries(def).sort()));
}

/** Identify added, removed and changed component/style definitions for the confirmation view. */
export function projectBookDiff(before, after) {
  const changes = [];
  for (const kind of ["components", "styles"]) {
    const old = new Map((before?.[kind] ?? []).map(item => [item.id, signature(item)]));
    for (const entry of after[kind]) {
      if (!old.has(entry.id)) changes.push({ kind, id: entry.id, change: "added" });
      else if (old.get(entry.id) !== signature(entry)) changes.push({ kind, id: entry.id, change: "changed" });
      old.delete(entry.id);
    }
    for (const id of old.keys()) changes.push({ kind, id, change: "removed" });
  }
  return changes;
}
