import { promises as fs } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const directory = path.dirname(createRequire(import.meta.url).resolve("@luxalgo/vela-pinets"));
const { version } = JSON.parse(await fs.readFile(path.join(directory, "../package.json"), "utf8"));
if (version !== "0.3.10") throw new Error(`Review chart worker cleanup before using Vela-PineTS ${version}.`);

// Vela-PineTS 0.3.10 routes deliberate terminate() through shutdown(error),
// which invokes session.handlers.onError and logs "[vela] indicator ... failed:
// Pine worker terminated." during normal feed switches or chart teardown.
// Keep genuine crash reporting intact while silencing onError on intentional terminate().
const requiredGuards = [
  `  post(msg) {
    this.worker?.postMessage(msg);
  }`,
  `  replyToWorker() {
    const worker = this.worker;
    return (msg) => {
      if (worker === this.worker) this.post(msg);
    };
  }`,
];

const replacements = [
  [
    `  terminate() {
    this.shutdown(new Error("Pine worker terminated."));
  }
  shutdown(error) {`,
    `  terminate() {
    /* Affentrader: deliberate chart/feed teardown must not report indicator failures. */
    this.shutdown(new Error("Pine worker terminated."), false);
  }
  shutdown(error, notifySessions = true) {`,
  ],
  [
    `    for (const pending of this.prepares.values()) pending.reject(error);`,
    `    if (notifySessions) for (const pending of this.prepares.values()) pending.reject(error);`,
  ],
  [
    `      duringShutdown(() => session.handlers.onError?.(error));`,
    `      if (notifySessions) duringShutdown(() => session.handlers.onError?.(error));`,
  ],
];

const changes = [];
for (const name of ["index.js", "index.cjs"]) {
  const file = path.join(directory, name);
  const original = await fs.readFile(file, "utf8");
  for (const guard of requiredGuards) {
    if (!original.includes(guard)) {
      throw new Error(`Expected upstream Pine worker lifecycle guard in ${name}.`);
    }
  }
  let source = original;
  for (const [before, after] of replacements) {
    const originalCount = source.split(before).length - 1;
    const patchedCount = source.split(after).length - 1;
    if (originalCount + patchedCount !== 1) {
      throw new Error(`Unexpected Pine worker lifecycle anchor in ${name}.`);
    }
    if (originalCount) source = source.replace(before, after);
  }
  if (original !== source) changes.push({ file, source });
}
for (const { file, source } of changes) {
  const temporary = `${file}.affentrader-lifecycle-tmp`;
  await fs.writeFile(temporary, source);
  await fs.rename(temporary, file);
}
if (changes.length) process.stdout.write(`Vela-PineTS: silenced deliberate terminate errors in ${changes.length} pinned bundles.\n`);
