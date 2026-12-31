import { promises as fs } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const directory = path.dirname(createRequire(import.meta.url).resolve("@luxalgo/vela-pinets"));
const { version } = JSON.parse(await fs.readFile(path.join(directory, "../package.json"), "utf8"));
if (version !== "0.3.10") throw new Error(`Review chart worker cleanup before using Vela-PineTS ${version}.`);

// Vela-PineTS 0.3.10 adopted safe worker teardown upstream: terminate() calls
// shutdown(), post() uses optional chaining (`this.worker?.postMessage(msg)`),
// and replyToWorker() checks `worker === this.worker` before posting back.
const requiredGuards = [
  `  terminate() {
    this.shutdown(new Error("Pine worker terminated."));
  }`,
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

for (const name of ["index.js", "index.cjs"]) {
  const file = path.join(directory, name);
  const source = await fs.readFile(file, "utf8");
  for (const guard of requiredGuards) {
    if (!source.includes(guard)) {
      throw new Error(`Expected upstream Pine worker lifecycle guard in ${name}.`);
    }
  }
}
