import { createServer } from "node:http";
import { parseArgs } from "node:util";

process.env.NODE_ENV ??= "production";
const { default: next } = await import("next");
const { values } = parseArgs({
  options: { hostname: { type: "string", default: "127.0.0.1" }, port: { type: "string" } },
});
const hostname = values.hostname;
const port = Number(values.port ?? process.env.PORT ?? 3000);
const app = next({ dev: false, hostname, port });
await app.prepare();
const handle = app.getRequestHandler();

createServer((request, response) => {
  // Fetch's Request constructor rejects TRACE before Next.js can invoke Proxy.
  if (request.method === "TRACE") {
    response.writeHead(405, { "Cache-Control": "no-store" }).end();
    return;
  }
  void handle(request, response);
}).listen(port, hostname, () => console.log(`CampusBite listening on http://${hostname}:${port}`));
