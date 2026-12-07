import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useLnurlPayPreview as useCoreLnurlPayPreview,
  type LnurlPayPreviewResult,
} from "@linky-fit/linky-core/react/wallet/useLnurlPayPreview";
import { appConfig } from "../platform/config";

/** The preview through the app's LNURL proxy, as the pay screens load it. */
const useLnurlPayPreview = (paymentTarget: string): LnurlPayPreviewResult =>
  useCoreLnurlPayPreview(paymentTarget, appConfig.lnurlProxyOrigin);

const renderPreviewHook = (target: string) => {
  const results: LnurlPayPreviewResult[] = [];
  const Harness: React.FC<{ target: string }> = ({ target: harnessTarget }) => {
    results.push(useLnurlPayPreview(harnessTarget));
    return null;
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => {
    root.render(<Harness target={target} />);
  });
  return {
    latest: () => results[results.length - 1],
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
};

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const mockPayRequestResponse = (minSendable: number, maxSendable: number) => {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(
      JSON.stringify({
        callback: "https://lnbits.cz/lnurlp/api/v1/lnurl/cb/KfCp5v",
        maxSendable,
        metadata: '[["text/plain", "Fixed price"]]',
        minSendable,
        tag: "payRequest",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    ),
  );
};

describe("useLnurlPayPreview", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports a fixed amount when minSendable equals maxSendable", async () => {
    mockPayRequestResponse(4352000, 4352000);
    const hook = renderPreviewHook("fixed@lnbits.cz");
    expect(hook.latest().loading).toBe(true);

    await flushMicrotasks();

    expect(hook.latest()).toMatchObject({
      error: null,
      fixedAmountSat: 4352,
      loading: false,
    });
    hook.unmount();
  });

  it("reports no fixed amount for a min/max range", async () => {
    mockPayRequestResponse(1000, 10000000000);
    const hook = renderPreviewHook("plex@21m.lol");
    await flushMicrotasks();

    expect(hook.latest()).toMatchObject({
      error: null,
      fixedAmountSat: null,
      loading: false,
    });
    expect(hook.latest().preview).toMatchObject({
      maxSendableSat: 10000000,
      minSendableSat: 1,
    });
    hook.unmount();
  });

  it("surfaces the server error reason", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "ERROR",
          reason: "Lightning address not found.",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const hook = renderPreviewHook("missing@21m.lol");
    await flushMicrotasks();

    expect(hook.latest()).toMatchObject({
      error: "Lightning address not found.",
      loading: false,
      preview: null,
    });
    hook.unmount();
  });
});
