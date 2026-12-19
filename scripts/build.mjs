/** Build the installable package into dist/ only. Sibling data/ is never touched. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");
try {
  if (fs.lstatSync(output).isSymbolicLink()) throw new Error("Refusing to build into a symlinked dist directory.");
  try { fs.lstatSync(path.join(output, "data")); throw new Error("Refusing to build over dist/data; preserve plugin data outside dist first."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
} catch (error) { if (error.code !== "ENOENT") throw error; }
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const common = { absWorkingDir: root, bundle: true, target: "es2022", minify: true, legalComments: "eof", metafile: true, logLevel: "warning" };
const frontend = await build({ ...common, entryPoints: ["src/main.ts"], outfile: path.join(output, "main.js"), format: "esm", platform: "browser" });
const backend = await build({ ...common, entryPoints: ["src/backend.ts"], outfile: path.join(output, "backend.cjs"), format: "cjs", platform: "node" });

// The API key lives in the backend only: no server package may reach the browser bundle,
// and the frontend itself bundles no dependency (the components load as separate assets).
for (const input of Object.keys(frontend.metafile.inputs)) if (!input.startsWith("src/")) throw new Error(`Unexpected frontend input: ${input}`);
for (const input of Object.keys(backend.metafile.inputs)) if (!input.startsWith("src/") && !input.startsWith("node_modules/")) throw new Error(`Unexpected backend input: ${input}`);
// zod is a dependency of @remotedraw/protocol that this plugin never calls. The bundler resolves it but must emit
// none of it: `npm audit` reports GHSA-mrhx-c7xc-m3w5 for the pinned version, and the package is only unaffected
// while no zod code is in either bundle.
for (const result of [frontend, backend]) for (const output of Object.values(result.metafile.outputs)) for (const [input, { bytesInOutput }] of Object.entries(output.inputs))
  if (bytesInOutput > 0 && /(^|\/)node_modules\/zod\//.test(input)) throw new Error(`zod code ended up in a bundle: ${input} (${bytesInOutput} bytes)`);
if (/rd_sk_[A-Za-z0-9]{8}/.test(fs.readFileSync(path.join(output, "main.js"), "utf8") + fs.readFileSync(path.join(output, "backend.cjs"), "utf8"))) throw new Error("A key-shaped string ended up in a bundle.");

// RemoteDraw's published browser build, copied unchanged so its own chunk, QR and worker paths keep working.
const elements = path.join(root, "node_modules/@remotedraw/elements");
const assets = path.join(output, "assets/remotedraw");
fs.mkdirSync(path.join(assets, "chunks"), { recursive: true });
fs.copyFileSync(path.join(elements, "dist/index.js"), path.join(assets, "index.js"));
for (const name of fs.readdirSync(path.join(elements, "dist/chunks")).sort()) fs.copyFileSync(path.join(elements, "dist/chunks", name), path.join(assets, "chunks", name));
const reachable = new Set(), queue = ["index.js"];
while (queue.length) {
  const file = queue.pop();
  if (reachable.has(file)) continue;
  if (!fs.existsSync(path.join(assets, file))) throw new Error(`RemoteDraw asset is missing: ${file}`);
  reachable.add(file);
  const text = fs.readFileSync(path.join(assets, file), "utf8");
  for (const match of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+\.js)["']|new URL\(\s*["'](\.{1,2}\/[^"']+\.js)["']\s*,\s*import\.meta\.url/g))
    queue.push(path.posix.join(path.posix.dirname(file), match[1] ?? match[2]));
}

for (const file of ["manifest.json", "README.md", "LICENSE", "THIRD-PARTY.md"]) fs.copyFileSync(path.join(root, file), path.join(output, file));
fs.copyFileSync(path.join(root, "src/styles.css"), path.join(output, "styles.css"));
// Third-party license text goes in assets/licenses/. A catalog install keeps only root files and assets/ (LearnHarness
// src/server/community-plugin-zip.ts), so a top-level licenses/ folder would never reach the user. The five RemoteDraw packages share one text.
const licenses = ["elements", "server", "client", "protocol", "geometry"].map(name => fs.readFileSync(path.join(root, "node_modules/@remotedraw", name, "LICENSE")));
if (licenses.some(text => !text.equals(licenses[0]))) throw new Error("The RemoteDraw packages no longer share one license text; package each one.");
fs.mkdirSync(path.join(output, "assets/licenses"), { recursive: true });
fs.writeFileSync(path.join(output, "assets/licenses/remotedraw-LICENSE"), licenses[0]);
// Libraries that @remotedraw/elements bundles without a license text of their own (React, qrcode, dijkstrajs).
// Their texts are kept in third-party-licenses/ and shipped next to RemoteDraw's.
const bundledLicenses = fs.readdirSync(path.join(root, "third-party-licenses")).sort();
for (const expected of ["dijkstrajs-LICENSE.md", "qrcode-LICENSE", "react-LICENSE"]) if (!bundledLicenses.includes(expected)) throw new Error(`Missing third-party license text: ${expected}`);
for (const name of bundledLicenses) fs.copyFileSync(path.join(root, "third-party-licenses", name), path.join(output, "assets/licenses", name));
const ROOT_FILES = ["LICENSE", "README.md", "THIRD-PARTY.md", "backend.cjs", "main.js", "manifest.json", "styles.css"];
const strays = fs.readdirSync(output).filter(name => !ROOT_FILES.includes(name) && name !== "assets");
if (strays.length) throw new Error(`Stray files at the package root: ${strays.join(", ")}`);

// Every packaged name must be one the host serves and the catalog accepts.
const files = [];
(function walk(directory) {
  for (const name of fs.readdirSync(directory).sort()) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) || name.length > 128) throw new Error(`Unsafe package file name: ${name}`);
    const file = path.join(directory, name);
    if (fs.statSync(file).isDirectory()) walk(file); else files.push(file);
  }
})(output);
const size = file => { const bytes = fs.readFileSync(file); return { bytes: bytes.length, gzip: zlib.gzipSync(bytes).length }; };
const sum = list => list.map(size).reduce((total, item) => ({ bytes: total.bytes + item.bytes, gzip: total.gzip + item.gzip }), { bytes: 0, gzip: 0 });
const kib = value => `${(value / 1024).toFixed(1)} KiB`;
const report = (label, value) => console.log(`${label.padEnd(38)} ${kib(value.bytes).padStart(11)}  gzip ${kib(value.gzip).padStart(10)}`);
report("main.js (always loaded)", size(path.join(output, "main.js")));
report("styles.css (always loaded)", size(path.join(output, "styles.css")));
report("backend.cjs (server side)", size(path.join(output, "backend.cjs")));
report("RemoteDraw components (on first open)", sum([...reachable].filter(file => !/qrcode|Worker/.test(file)).map(file => path.join(assets, file))));
report("  + QR code and texture worker", sum([...reachable].filter(file => /qrcode|Worker/.test(file)).map(file => path.join(assets, file))));
report(`whole package (${files.length} files)`, sum(files));
console.log(`Built Phone Pen plugin only: ${output}`);
