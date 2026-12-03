import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const project = resolve(root, "..");
const publicDir = resolve(root, "public");
const mounts = [
  ["/arena/art/", [resolve(project, "arena/art")]],
  ["/arena/dist/", [resolve(project, "arena/dist")]],
  ["/arena/", [resolve(project, "arena/dist")]],
  [
    "/effects/",
    [resolve(project, "effects"), resolve(project, "effects/dist")],
  ],
  ["/art/", [resolve(root, "art"), resolve(root, "public/models/reference")]],
  ["/", [publicDir]],
];
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
  ".bin": "application/octet-stream",
};
const args = process.argv.slice(2);
const portFlag = args.indexOf("--port");
const port = Number(
  portFlag >= 0
    ? args[portFlag + 1]
    : process.env.PORT || args.find((x) => /^\d+$/.test(x)) || 4173,
);
const host = process.env.HOST || "127.0.0.1";

const server = createServer(async (req, res) => {
  try {
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const path = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    const [prefix, roots] = mounts.find(([prefix]) => path.startsWith(prefix));
    const subpath = path.slice(prefix.length) || "index.html";
    for (const base of roots) {
      const file = resolve(base, subpath);
      const within = relative(base, file);
      if (within.startsWith("..") || isAbsolute(within)) {
        res.writeHead(403).end();
        return;
      }
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) continue;
      res.writeHead(200, {
        "Content-Type":
          types[extname(file).toLowerCase()] || "application/octet-stream",
        "Content-Length": info.size,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache",
      });
      if (req.method === "HEAD") res.end();
      else
        createReadStream(file)
          .on("error", () => res.destroy())
          .pipe(res);
      return;
    }
    res.writeHead(404).end("Not found");
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});
server.listen(port, host, () =>
  console.log(`青溪茶埠 · http://${host}:${server.address().port}/`),
);
