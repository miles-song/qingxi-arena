import { build } from "esbuild";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, "client");
const output = resolve(root, "public");
await mkdir(output, { recursive: true });
const html = await readFile(resolve(source, "index.html"), "utf8");
const icons = [
  ...new Set(
    [...html.matchAll(/data-icon="([a-z0-9-]+)"/g)]
      .map((match) => match[1])
      .concat("pause"),
  ),
];
const svg = await Promise.all(
  icons.map(async (name) => {
    const text = await readFile(
      resolve(root, "node_modules/lucide-static/icons", name + ".svg"),
      "utf8",
    );
    return [
      name,
      text
        .slice(text.indexOf("<svg"))
        .replace("<svg", '<svg aria-hidden="true"'),
    ];
  }),
);
const iconMap = new Map(svg);
let page = html.replace(
  /<i\s+data-icon="([a-z0-9-]+)"\s*>\s*<\/i\s*>/g,
  (_, name) => iconMap.get(name),
);
page = page.replace(
  "</body>",
  `<template id="pause-icon">${iconMap.get("pause")}</template></body>`,
);
await writeFile(resolve(output, "index.html"), page);
await copyFile(
  resolve(source, "workshop.css"),
  resolve(output, "workshop.css"),
);
await build({
  absWorkingDir: root,
  entryPoints: ["client/workshop.js"],
  nodePaths: [resolve(root, "node_modules")],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  legalComments: "eof",
  outfile: "public/workshop.js",
  logLevel: "info",
});
