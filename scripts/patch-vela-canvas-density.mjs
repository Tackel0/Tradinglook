import { promises as fs } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const dist = path.dirname(createRequire(import.meta.url).resolve("@luxalgo/vela"));
const { version } = JSON.parse(await fs.readFile(path.join(dist, "../package.json"), "utf8"));
if (version !== "0.11.12") throw new Error(`Review chart canvas density before using Vela ${version}.`);
// Backing resolution and input geometry use the same effective pixel ratio.
const originalDpr = `effectiveDpr() {
    const raw = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
    return this.maxDpr !== null ? Math.min(raw, this.maxDpr) : raw;
  }`;
const adaptedDpr = `effectiveDpr() {
    const raw = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
    const cssCap = this.wrapper ? Number.parseFloat(getComputedStyle(this.wrapper).getPropertyValue("--chart-canvas-max-dpr")) : NaN;
    const cap = Math.min(this.maxDpr !== null ? this.maxDpr : Infinity, cssCap > 0 ? cssCap : Infinity);
    return Number.isFinite(cap) ? Math.min(raw, cap) : raw;
  }`;
const canvasPatches = [
  [`for (const l of this.extLayers) {
      const lazy = typeof l.instance.hasContent === "function" || this.layerGateActive(l) !== null;
      if (!lazy || l.canvas.width > 0 && l.canvas.height > 0) size(l.canvas);
      else sizeCss(l.canvas);
    }`, `for (const l of this.extLayers) {
      if (l.instance.resizeBacking) {
        l.instance.resizeBacking(bw, bh);
        sizeCss(l.canvas);
      } else {
        const lazy = typeof l.instance.hasContent === "function" || this.layerGateActive(l) !== null;
        if (!lazy || l.canvas.width > 0 && l.canvas.height > 0) size(l.canvas);
        else sizeCss(l.canvas);
      }
    }`],
  [`const lazy = typeof instance.hasContent === "function";
    const canvas = this.createPlotCanvas({ minSize: 0 });
    if (!lazy && this.dataCanvas.width > 0 && this.dataCanvas.height > 0) {
      canvas.width = this.dataCanvas.width;
      canvas.height = this.dataCanvas.height;
    }
    canvas.style.width = this.dataCanvas.style.width || "100%";
    canvas.style.height = this.dataCanvas.style.height || "100%";
    const entry = { def, instance, canvas, channel, owner: model.id, wasActive: false };
    this.extLayers.push(entry);
    this.plot.insertBefore(canvas, this.chromeCanvas);
    entry.instance.mount(canvas);`, `const lazy = typeof instance.hasContent === "function" || typeof instance.resizeBacking === "function";
    const canvas = this.createPlotCanvas({ minSize: 0 });
    if (!lazy && this.dataCanvas.width > 0 && this.dataCanvas.height > 0) {
      canvas.width = this.dataCanvas.width;
      canvas.height = this.dataCanvas.height;
    }
    canvas.style.width = this.dataCanvas.style.width || "100%";
    canvas.style.height = this.dataCanvas.style.height || "100%";
    const entry = { def, instance, canvas, channel, owner: model.id, wasActive: false };
    this.extLayers.push(entry);
    this.plot.insertBefore(canvas, this.chromeCanvas);
    entry.instance.mount(canvas);
    entry.instance.resizeBacking?.(this.dataCanvas.width, this.dataCanvas.height);`],
  [`const gate = this.layerGateActive(l);
        if (gate === false) {
          if (l.wasActive) {
            l.instance.render(this.extLayerArgs(l, lp.scale, lp.bounds, nowMs));
            l.wasActive = false;
          }
          this.releaseCanvas(l.canvas);
          continue;
        }
        const args = this.extLayerArgs(l, lp.scale, lp.bounds, nowMs);
        if (l.instance.hasContent && !l.instance.hasContent(args)) {
          l.wasActive = false;
          this.releaseCanvas(l.canvas);
          continue;
        }`, `const gate = this.layerGateActive(l);
        if (gate === false) {
          if (l.wasActive) {
            l.instance.render(this.extLayerArgs(l, lp.scale, lp.bounds, nowMs));
            l.wasActive = false;
            l.hadContentCheck = false;
          } else if (l.hadContentCheck) {
            l.instance.hasContent?.(this.extLayerArgs(l, lp.scale, lp.bounds, nowMs));
            l.hadContentCheck = false;
          }
          this.releaseCanvas(l.canvas);
          continue;
        }
        const args = this.extLayerArgs(l, lp.scale, lp.bounds, nowMs);
        if (l.instance.hasContent) {
          l.hadContentCheck = true;
          if (!l.instance.hasContent(args)) {
            l.wasActive = false;
            this.releaseCanvas(l.canvas);
            continue;
          }
        }`],
  // Release the drawing buffers promptly when changing charts or layouts.
  ["this.wrapper?.remove();\n  }\n  // ── price data", `/* Affentrader: free detached plot backing buffers before garbage collection. */
    for (const canvas of this.plot?.querySelectorAll("canvas") ?? []) {
      if (canvas.width) canvas.width = 0;
      if (canvas.height) canvas.height = 0;
    }
    this.wrapper?.remove();
  }
  // ── price data`],
];
const changes = [];
let found = 0;
for (const name of await fs.readdir(dist)) {
  if (!/\.(?:js|cjs)$/.test(name) || name.endsWith(".min.js")) continue;
  const file = path.join(dist, name);
  const source = await fs.readFile(file, "utf8");
  // The standalone build nests the renderer two spaces deeper than the ESM build.
  const indent = name.startsWith("vela.") ? "  " : "";
  const indentLines = value => value.replaceAll("\n", `\n${indent}`);
  const dprBefore = indentLines(originalDpr);
  const dprAfter = indentLines(adaptedDpr);
  const oldCount = source.split(dprBefore).length - 1;
  const newCount = source.split(dprAfter).length - 1;
  if (oldCount + newCount === 0) continue;
  if (oldCount + newCount !== 1) throw new Error(`Unexpected chart density anchor in ${name}.`);
  let next = oldCount ? source.replace(dprBefore, dprAfter) : source;
  for (const [original, adapted] of canvasPatches) {
    const sizeName = indent ? "size3(" : "size(";
    const sizeCssName = indent ? "sizeCss(" : "sizeCss(";
    const before = indentLines(original).replaceAll("size(", sizeName).replaceAll("sizeCss(", sizeCssName);
    const after = indentLines(adapted).replaceAll("size(", sizeName).replaceAll("sizeCss(", sizeCssName);
    if (next.includes(after)) continue;
    // Fallback if global bundle kept `size(` instead of `size3(`
    const altBefore = indentLines(original);
    const altAfter = indentLines(adapted);
    if (next.includes(altAfter)) continue;
    if (next.split(before).length === 2) {
      next = next.replace(before, after);
    } else if (next.split(altBefore).length === 2) {
      next = next.replace(altBefore, altAfter);
    } else {
      throw new Error(`Unexpected chart canvas sizing anchor in ${name}.`);
    }
  }
  found++;
  if (next !== source) changes.push({ file, source: next });
}
if (found !== 5) throw new Error(`Expected five Vela canvas sizing bundles, found ${found}.`);
for (const { file, source } of changes) {
  const temporary = `${file}.affentrader-density-tmp`;
  await fs.writeFile(temporary, source);
  await fs.rename(temporary, file);
}
if (changes.length) process.stdout.write(`Vela canvas density: adapted ${changes.length} pinned bundles.\n`);
