import { PaymentRequestId } from "./nut18";
import {
  isAllowedPaymentRequestPostUrl,
  postPaymentRequestPayload,
} from "./post";

const proof = {
  id: "00ad268c4d1f5826",
  amount: 8,
  secret: "secret",
  C: "02" + "ab".repeat(32),
};
const payload = {
  id: PaymentRequestId.make("req-1"),
  memo: "coffee",
  mint: "https://mint.example",
  unit: "sat",
  proofs: [proof],
};

const recordingFetch = (respond: () => Promise<Response>) => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    calls.push({ url: String(input), init });
    return respond();
  };
  return { calls, fetch };
};

describe("isAllowedPaymentRequestPostUrl", () => {
  it("rejects other schemes and unparseable input", () => {
    for (const url of [
      "ftp://pay.example",
      "javascript:alert(1)",
      "not a url",
      "",
    ]) {
      expect(isAllowedPaymentRequestPostUrl(url, { allowHttp: true })).toBe(
        false,
      );
    }
  });
});

describe("postPaymentRequestPayload", () => {
  it("POSTs the payload as JSON without credentials", async () => {
    const http = recordingFetch(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );

    const outcome = await postPaymentRequestPayload({
      url: "https://pay.example/req",
      payload,
      fetch: http.fetch,
    });

    expect(outcome).toEqual({ _tag: "Delivered" });
    expect(http.calls).toHaveLength(1);
    const [call] = http.calls;
    expect(call?.url).toBe("https://pay.example/req");
    expect(call?.init).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(String(call?.init?.body))).toEqual({
      mint: "https://mint.example",
      unit: "sat",
      proofs: [proof],
      id: "req-1",
      memo: "coffee",
    });
  });

  it("sends nothing to an http url unless allowHttp", async () => {
    const http = recordingFetch(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );

    expect(
      await postPaymentRequestPayload({
        url: "http://pay.example/req",
        payload,
        fetch: http.fetch,
      }),
    ).toEqual({ _tag: "InsecureUrl" });
    expect(http.calls).toEqual([]);

    expect(
      await postPaymentRequestPayload({
        url: "http://localhost:3338/req",
        payload,
        allowHttp: true,
        fetch: http.fetch,
      }),
    ).toEqual({ _tag: "Delivered" });
  });
});
