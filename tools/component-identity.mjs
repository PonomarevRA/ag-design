import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** Fingerprint the runnable export and its bundled dependencies. Never import or execute package code. */
export async function componentIdentities(root, components) {
  const folder = path.join(root, "packages", "components");
  const options = {
    absWorkingDir: folder, bundle: true, write: false, platform: "browser",
    format: "esm", legalComments: "none", treeShaking: true, minify: true,
  };
  // Changes in global styles can affect any control, even when its JS does not change.
  const shared = createHash("sha256");
  for (const file of ["tokens.css", "styles.css"]) {
    const result = await build({ ...options, entryPoints: [file] });
    shared.update(result.outputFiles[0].contents);
  }
  const styles = shared.digest("hex");
  const hashes = {};
  for (const item of components) {
    const name = item.exportName;
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error("Invalid export name");
    const result = await build({
      ...options,
      stdin: { contents: 'export { ' + name + ' } from "./index.js";', resolveDir: folder },
    });
    hashes[name] = createHash("sha256").update(styles).update(result.outputFiles[0].contents).digest("hex");
  }
  return hashes;
}

/** Attach build-only fingerprints separately from the archive receipt and individual vendor files. */
export async function bindImplementations(root, manifest, components, packageSha256) {
  const data = JSON.parse(await readFile(manifest, "utf8"));
  const implementationHashes = await componentIdentities(root, components);
  return JSON.stringify({ ...data, packageSha256, implementationHashes }, null, 2) + "\n";
}
