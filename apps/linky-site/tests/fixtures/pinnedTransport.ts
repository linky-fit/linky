import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { pinnedTransport } from "../../api/_safeFetch.js";

const [keyPath, certPath] = process.argv.slice(2);
assert(keyPath && certPath);
const server = createServer(
  { key: readFileSync(keyPath), cert: readFileSync(certPath) },
  (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ host: req.headers.host }));
  },
);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
try {
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const host = `pinning.invalid:${addr.port}`;
  const pin = [{ address: "127.0.0.1", family: 4 }];
  const res = await pinnedTransport.request(new URL(`https://${host}/`), pin);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.text), { host });
  await assert.rejects(
    pinnedTransport.request(
      new URL(`https://wrong.invalid:${addr.port}/`),
      pin,
    ),
  );
  process.stdout.write(
    "Connected to the pinned TLS address with the original hostname verified.\n",
  );
} finally {
  await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
}
