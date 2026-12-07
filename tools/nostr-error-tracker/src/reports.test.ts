import { describe, expect, it } from "vitest";
import { parseReport } from "./reports";

const metadata = {
  wrapId: "wrap-1",
  rumorId: "rumor-1",
  senderPubkey: "ephemeral-sender",
  relay: "wss://relay.example",
};
const payload = {
  v: 1,
  id: "report-1",
  createdAtSec: 1_780_000_000,
  direction: "out",
  status: "error",
  method: "lightning_invoice",
  phase: "melt",
  mint: "https://mint.example",
  amountBucket: "lte_1000",
  feeBucket: null,
  errorCode: "mint_failed",
  errorDetail: "Mint rejected the request",
  appVersion: "26.9.5",
  appHost: "linky.fit",
  devicePlatform: "android",
  appRuntime: "native",
};

describe("parseReport", () => {
  it("retains the complete report, Nostr metadata and unmodified raw payload", () => {
    const content = JSON.stringify({
      ...payload,
      futureContext: { attempts: 3 },
    });
    expect(parseReport(content, metadata)).toEqual({
      ...metadata,
      id: payload.id,
      createdAtSec: payload.createdAtSec,
      direction: "out",
      status: "error",
      method: payload.method,
      phase: payload.phase,
      mint: payload.mint,
      amountBucket: payload.amountBucket,
      feeBucket: null,
      paymentType: null,
      errorCode: payload.errorCode,
      errorDetail: payload.errorDetail,
      appVersion: payload.appVersion,
      appHost: payload.appHost,
      devicePlatform: payload.devicePlatform,
      appRuntime: payload.appRuntime,
      rawContent: content,
    });
  });

  it("excludes successful outcomes", () => {
    expect(
      parseReport(JSON.stringify({ ...payload, status: "ok" }), metadata),
    ).toBeNull();
  });

  it.each([
    "not json",
    JSON.stringify({ ...payload, v: 2 }),
    JSON.stringify({ ...payload, errorCode: { message: "failure" } }),
    JSON.stringify({ ...payload, direction: "sideways" }),
  ])("rejects malformed report %s", (content) => {
    expect(parseReport(content, metadata)).toBeNull();
  });

  it("accepts old errors without environment or error text", () => {
    expect(
      parseReport(
        JSON.stringify({
          id: "legacy",
          createdAtSec: payload.createdAtSec,
          direction: "in",
          status: "error",
          method: "cashu_receive",
          phase: "receive",
        }),
        metadata,
      ),
    ).toMatchObject({
      id: "legacy",
      appVersion: null,
      appHost: null,
      devicePlatform: null,
      appRuntime: null,
      errorCode: null,
      errorDetail: null,
    });
  });

  it.each([
    ["ios", "iphone", "native"],
    ["web", "unknown", "web"],
  ])("maps legacy %s platform", (platform, devicePlatform, appRuntime) => {
    expect(
      parseReport(
        JSON.stringify({
          ...payload,
          devicePlatform: undefined,
          appRuntime: undefined,
          platform,
        }),
        metadata,
      ),
    ).toMatchObject({ devicePlatform, appRuntime });
  });

  it("prefers explicit environment fields over legacy platform", () => {
    expect(
      parseReport(JSON.stringify({ ...payload, platform: "web" }), metadata),
    ).toMatchObject({ devicePlatform: "android", appRuntime: "native" });
  });
});
