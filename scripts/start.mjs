import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { parseArgs } from "node:util";
import { hstsPolicy } from "../src/lib/deployment-config.mjs";

process.env.NODE_ENV ??= "production";
const { default: next } = await import("next");
const { values } = parseArgs({
  options: {
    hostname: { type: "string", default: "127.0.0.1" }, port: { type: "string" },
    "tls-key": { type: "string" }, "tls-cert": { type: "string" },
  },
});
const hostname = values.hostname;
const port = Number(values.port ?? process.env.PORT ?? 3000);
const keyPath = values["tls-key"];
const certPath = values["tls-cert"];
if (Boolean(keyPath) !== Boolean(certPath)) throw new Error("Supply both --tls-key and --tls-cert for direct HTTPS.");
const tls = keyPath && certPath ? { key: readFileSync(keyPath), cert: readFileSync(certPath) } : null;
const app = next({ dev: false, hostname, port });
await app.prepare();
const handle = app.getRequestHandler();

/** @type {import("node:http").RequestListener} */
const requestListener = (request, response) => {
  if (tls || process.env.CAMPUSBITE_HTTPS_ONLY === "1") response.setHeader("Strict-Transport-Security", hstsPolicy);
  // Fetch's Request constructor rejects TRACE before Next.js can invoke Proxy.
  if (request.method === "TRACE") {
    response.writeHead(405, { "Cache-Control": "no-store" }).end();
    return;
  }
  void handle(request, response);
};
const server = tls ? createHttpsServer(tls, requestListener) : createServer(requestListener);
server.listen(port, hostname, () => console.log(`CampusBite listening on ${tls ? "https" : "http"}://${hostname}:${port}`));
