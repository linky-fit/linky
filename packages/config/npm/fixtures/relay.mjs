import assert from "node:assert/strict";
import { once } from "node:events";
import { Effect, Schema as S } from "effect";
import { WebSocketServer } from "ws";
import {
  NostrTransport,
  RelayUrl,
  makeNostrTransportSimplePool,
} from "@linky-fit/linkstr";

const decodeReq = S.decodeUnknownOption(
  S.fromJsonString(
    S.Tuple([
      S.Literal("REQ"),
      S.String,
      S.Struct({
        ids: S.optional(S.Array(S.String)),
        limit: S.optional(S.Number),
      }),
    ]),
  ),
);
const srv = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await once(srv, "listening");
const addr = srv.address();
if (!addr || typeof addr === "string") throw new Error("No relay port");
let [conns, pings] = [0, 0];
const ok = Promise.withResolvers();
srv.on("connection", (ws) => {
  conns++;
  ws.on("message", (d) => {
    const dec = decodeReq(d.toString());
    if (dec._tag === "None") return;
    const [, id, f] = dec.value;
    if (f.ids?.[0] === "a".repeat(64)) {
      if (f.limit !== 1)
        return ok.reject(new Error("Keepalive must request limit: 1"));
      if (++pings === 2) ok.resolve();
    }
    ws.send(JSON.stringify(["EOSE", id]));
  });
});
try {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.forkScoped(
          (yield* NostrTransport).subscribe(
            RelayUrl.make(`ws://127.0.0.1:${addr.port}`),
            [{ kinds: [1] }],
            () => {},
          ),
        );
        yield* Effect.tryPromise(() => ok.promise);
      }).pipe(
        Effect.provide(
          makeNostrTransportSimplePool({ allowInsecureLocalhost: true }),
        ),
        Effect.timeout("70 seconds"),
      ),
    ),
  );
  assert.equal(conns, 1, "Healthy relay reconnected between keepalives");
  assert.equal(pings, 2);
  console.log(
    "Packed linkstr: two real WebSocket keepalives used limit: 1 on one connection",
  );
} finally {
  for (const c of srv.clients) c.terminate();
  await new Promise((r) => srv.close(r));
}
