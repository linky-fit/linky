import { Option, Schema } from "effect";
import {
  getInspectorEmissionEnabled,
  reportInspectorRows,
} from "../../inspector/inspector";
import { sleep } from "../../utils/time";
import { makeNpubCashAuthHeader } from "./npubCash";

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;
const SWEEP_GAP_MS = 1_000;

const decodeServerMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        type: Schema.Literal("challenge"),
        payload: Schema.Struct({ url: Schema.String }),
      }),
      Schema.Struct({
        type: Schema.Literal("update"),
        payload: Schema.Struct({ quoteId: Schema.String }),
      }),
      Schema.Struct({
        type: Schema.Literals(["challenge-success", "error"]),
      }),
    ]),
  ),
);

const report = (
  server: string,
  tag: string,
  summary: string,
  quoteIds: string[] = [],
): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "cashu",
      tag,
      summary,
      links: { quote: quoteIds },
      context: { server },
      payload: {},
    },
  ]);
};

export interface NpubCashPush {
  /**
   * Call on every poll: signs in again, and replaces a socket that went silent
   * since the last call. The traffic keeps idle proxies from closing it, and
   * the sign-in restores the pushes, which the server stops for the whole
   * account when any of its sockets closes, even one a network switch left behind.
   */
  readonly keepAlive: () => void;
  readonly close: () => void;
}

/**
 * Runs `sweep` as soon as npubcash-server says a lightning address quote was
 * paid. The message only names the moment: what was paid is always read by the
 * sweep, and polling carries on beside the socket for servers that refuse it.
 * `sweep` answers false while it cannot run (the wallet is busy, another sweep
 * runs) and is asked again; messages arriving meanwhile share the next sweep.
 *
 * The server pushes to the account's latest sign-in only and leaves its other
 * sockets open, so of two devices one sweeps at once and syncs to the other.
 */
export const openNpubCashPush = ({
  nsec,
  serverUrl,
  sweep,
}: {
  readonly nsec: string;
  readonly serverUrl: string;
  readonly sweep: () => Promise<boolean>;
}): NpubCashPush => {
  const url = `${serverUrl.replace(/^http/, "ws")}/api/v2/ws/quote`;
  let closed = false;
  let socket: WebSocket | null = null;
  let signedIn = false;
  let heardSinceKeepAlive = true;
  let retryMs = FIRST_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let sweepOwed = false;
  let sweeping = false;

  const sweepSoon = async () => {
    sweepOwed = true;
    if (sweeping) return;
    sweeping = true;
    while (sweepOwed && !closed) {
      sweepOwed = false;
      if (!(await sweep())) sweepOwed = true;
      await sleep(SWEEP_GAP_MS);
    }
    sweeping = false;
  };

  const replace = (old: WebSocket, reason: string) => {
    if (socket !== old) return;
    socket = null;
    old.close();
    const delayMs = Math.round(retryMs * (0.5 + Math.random()));
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    retryTimer = setTimeout(connect, delayMs);
    report(
      serverUrl,
      "npubCash.pushClosed",
      `payment push closed (${reason}), next attempt in ${Math.round(delayMs / 1000)} s`,
    );
  };

  /** Signed for this socket's own address, the header opens nothing else on the server. */
  const signIn = async (ws: WebSocket) => {
    const payload = await makeNpubCashAuthHeader(nsec, url, "GET");
    if (socket === ws)
      ws.send(JSON.stringify({ type: "challenge-response", payload }));
  };

  const connect = () => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      report(serverUrl, "npubCash.pushClosed", "payment push unavailable");
      return;
    }
    socket = ws;
    signedIn = false;
    heardSinceKeepAlive = true;
    ws.onclose = () => replace(ws, "connection lost");
    ws.onmessage = ({ data }) => {
      const message = Option.getOrNull(decodeServerMessage(data));
      if (socket !== ws || message === null) return;
      heardSinceKeepAlive = true;
      switch (message.type) {
        case "challenge":
          if (message.payload.url === url) void signIn(ws);
          else replace(ws, `challenge names ${message.payload.url}`);
          return;
        case "challenge-success":
          // The first sign-in does not end the backoff: the server may close the socket right after it.
          if (signedIn) {
            retryMs = FIRST_RETRY_MS;
            return;
          }
          signedIn = true;
          report(serverUrl, "npubCash.pushOpened", "payment push opened");
          return;
        case "error":
          replace(ws, "refused by the server");
          return;
        case "update":
          report(
            serverUrl,
            "npubCash.paidPushed",
            "the server says a lightning address quote was paid",
            [message.payload.quoteId],
          );
          void sweepSoon();
      }
    };
  };

  connect();

  return {
    keepAlive: () => {
      if (socket === null) return;
      if (!heardSinceKeepAlive) return replace(socket, "silent");
      heardSinceKeepAlive = false;
      if (signedIn) void signIn(socket);
    },
    close: () => {
      closed = true;
      clearTimeout(retryTimer);
      const open = socket;
      socket = null;
      open?.close();
    },
  };
};
