import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { TokenTransfer } from "@linky-fit/linkshu";
import type { StoredOperation } from "@linky-fit/linkshu";
import {
  createStoredProofFixture,
  createTransferFixture,
} from "../../testUtils/cashuInventory";
import {
  buildCashuToken,
  reencodeCashuToken,
} from "@linky-fit/linky-core/testing/cashuToken";
import {
  isShownDeferredReceive,
  receivedTokenProofs,
  sentTokenClaims,
  takenTokenProofs,
} from "./cashuTransfers";
import { getCashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { tokenProofsKey } from "@linky-fit/linky-core/lib/tokenText";

const tokenOf = (name: string) => buildCashuToken({ secretPrefix: name });
const keyOf = (name: string) => tokenProofsKey(tokenOf(name));

const transfer = (
  id: string,
  kind: "send" | "receive",
  status: TokenTransfer["status"],
) =>
  Schema.decodeUnknownSync(TokenTransfer)(
    createTransferFixture({ id, kind, status, tokenText: tokenOf(id) }),
  );

describe("takenTokenProofs", () => {
  it("counts a deferred token as taken, discarded or not, and leaves an interrupted receive to resume", () => {
    const taken = takenTokenProofs(
      [
        transfer("AQEBAQEBAQEBAQEBAQEBAQ", "send", "issued"),
        transfer("AgICAgICAgICAgICAgICAg", "receive", "done"),
        transfer("AwMDAwMDAwMDAwMDAwMDAw", "receive", "pending"),
      ],
      [
        createTransferFixture({
          id: "BAQEBAQEBAQEBAQEBAQEBA",
          kind: "deferredReceive",
          status: "pending",
          tokenText: tokenOf("deferred"),
        }),
        createTransferFixture({
          id: "BQUFBQUFBQUFBQUFBQUFBQ",
          kind: "deferredReceive",
          status: "done",
          tokenText: tokenOf("discarded"),
        }),
      ],
    );

    expect([...taken].sort()).toEqual(
      [
        keyOf("AQEBAQEBAQEBAQEBAQEBAQ"),
        keyOf("AgICAgICAgICAgICAgICAg"),
        keyOf("deferred"),
        keyOf("discarded"),
      ].sort(),
    );
  });

  it("leaves a token open whose deferral a retry handed over to a receive that failed transiently", () => {
    const tokenText = tokenOf("handedover");
    const handedOver = createTransferFixture({
      id: "BAQEBAQEBAQEBAQEBAQEBA",
      kind: "deferredReceive",
      status: "done",
      tokenText,
    });
    const receive = (error: string) =>
      Schema.decodeUnknownSync(TokenTransfer)(
        createTransferFixture({
          id: "BQUFBQUFBQUFBQUFBQUFBQ",
          kind: "receive",
          status: "failed",
          tokenText,
          error,
        }),
      );

    const unreachable = receive(
      JSON.stringify({ _tag: "MintUnreachable", detail: "fetch failed" }),
    );
    const spent = receive(JSON.stringify({ _tag: "TokenAlreadySpent" }));

    const key = keyOf("handedover") ?? "";
    expect(takenTokenProofs([unreachable], [handedOver]).has(key)).toBe(false);
    expect(takenTokenProofs([spent], [handedOver]).has(key)).toBe(true);
  });
});

describe("receivedTokenProofs", () => {
  it("holds only the tokens whose receive is done", () => {
    const received = receivedTokenProofs([
      transfer("AQEBAQEBAQEBAQEBAQEBAQ", "send", "done"),
      transfer("AgICAgICAgICAgICAgICAg", "receive", "done"),
      transfer("AwMDAwMDAwMDAwMDAwMDAw", "receive", "failed"),
      transfer("BAQEBAQEBAQEBAQEBAQEBA", "receive", "pending"),
    ]);

    expect([...received]).toEqual([keyOf("AgICAgICAgICAgICAgICAg")]);
  });
});

describe("isShownDeferredReceive", () => {
  const deferral = (status: StoredOperation["status"], unit: string) =>
    createTransferFixture({
      id: "BAQEBAQEBAQEBAQEBAQEBA",
      kind: "deferredReceive",
      status,
      tokenText: tokenOf("deferred"),
      unit,
    });

  it("shows only pending sat deferrals, whose amounts the wallet sums as sat", () => {
    expect(isShownDeferredReceive(deferral("pending", "sat"))).toBe(true);
    expect(isShownDeferredReceive(deferral("pending", "usd"))).toBe(false);
    expect(isShownDeferredReceive(deferral("done", "sat"))).toBe(false);
  });
});

describe("sentTokenClaims", () => {
  const handedOut = (id: string, operationId: string) =>
    createStoredProofFixture({ id, operationId, state: "handedOut" });

  it("marks an own send claimed once it closed done with no proof left unspent", () => {
    const claimed = transfer("AQEBAQEBAQEBAQEBAQEBAQ", "send", "done");
    const forgotten = transfer("AgICAgICAgICAgICAgICAg", "send", "done");
    const open = transfer("BQUFBQUFBQUFBQUFBQUFBQ", "send", "issued");
    const returned = transfer("AwMDAwMDAwMDAwMDAwMDAw", "send", "returned");
    const received = transfer("BAQEBAQEBAQEBAQEBAQEBA", "receive", "done");

    const claims = sentTokenClaims(
      [claimed, forgotten, open, returned, received],
      [handedOut("CAgICAgICAgICAgICAgICA", forgotten.id)],
    );

    expect([...claims]).toEqual([
      [tokenProofsKey(claimed.tokenText), true],
      [tokenProofsKey(forgotten.tokenText), false],
      [tokenProofsKey(open.tokenText), false],
      [tokenProofsKey(returned.tokenText), false],
    ]);
  });

  it("finds a send by its proofs whether the message carries it as v4 text or a NUT-18 payload", () => {
    const token = tokenOf("paid");
    const { payload, v4 } = reencodeCashuToken(token);
    const send = Schema.decodeUnknownSync(TokenTransfer)(
      createTransferFixture({
        id: "AQEBAQEBAQEBAQEBAQEBAQ",
        kind: "send",
        status: "done",
        tokenText: v4,
      }),
    );

    const claims = sentTokenClaims([send], []);

    expect(
      getCashuTokenMessageInfo(payload, new Set(), true, claims)?.sent,
    ).toBe("claimed");
    expect(
      getCashuTokenMessageInfo(payload, takenTokenProofs([send], []))?.isValid,
    ).toBe(false);
  });
});
