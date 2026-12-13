import type * as Signer from "@linky-fit/linkauth/signer";
import * as Lstr from "@linky-fit/linkstr";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import * as LM from "@linky-fit/linky-core/lib/misc";
import * as RS from "@linky-fit/linky-core/react/settings";
import { makeNostrRelays } from "@linky-fit/linky-core/utils";
import { Exit } from "effect";
import { finalizeEvent } from "nostr-tools";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import * as SiteL from "../../test/siteLoginFixtures";
import { appConfig } from "../platform/config";
type LogIn = (
  r: Lstr.NostrConnectRequest,
) => Promise<Exit.Exit<Lstr.NostrConnectLoginReceipt, { _tag: string }>>;
type Report = (row: {
  tag: string;
  payload: unknown;
  links?: Record<string, unknown>;
}) => void;
const mocks = vi.hoisted(() => ({
  deliver: vi.fn(),
  logIn: vi.fn<LogIn>(),
  report: vi.fn<Report>(),
  sign: vi.fn(),
}));
type Job = { readonly sign: unknown } | { readonly deliver: unknown };
vi.mock("@linky-fit/linkstr-react", async (orig) => {
  const cmds = {
    nostrConnectLogin: mocks.logIn,
    run: (j: Job) =>
      "sign" in j ? mocks.sign(j.sign) : mocks.deliver(j.deliver),
  };
  return {
    ...(await orig<typeof import("@linky-fit/linkstr-react")>()),
    useLinkstrCommands: () => cmds,
  };
});
vi.mock("@linky-fit/linky-core/lib/misc", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/lib/misc")>()),
  deliverSiteLogin: (d: unknown): Job => ({ deliver: d }),
  signSiteLoginAsIdentity: (t: unknown): Job => ({ sign: t }),
}));
vi.mock("@linky-fit/linky-core/inspector", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/inspector")>()),
  reportAppLog: mocks.report,
}));
const { isRelayUrl } = makeNostrRelays(appConfig.nostrRelays);
const CLIENT = makeIdentity().pubkey;
const URL_Q = "&url=https%3A%2F%2Fexample.com";
const relayLogin = (q: string): LM.SiteLoginRequest => {
  const request = Lstr.parseNostrConnectUri(
    `nostrconnect://${CLIENT}?relay=wss%3A%2F%2Frelay.example.com&secret=s3cr3t${q}`,
  );
  if (!request) throw new Error("bad fixture URI");
  return { channel: "relay", request };
};
const RELAY = relayLogin(`&name=Example${URL_Q}&perms=sign_event%3A24139`);
const UNSUPPORTED = relayLogin(`&name=Example${URL_Q}`);
const CB_LINK = `https://app.linky.fit/#${SiteL.linkauthFragment({ cb: SiteL.CALLBACK_URL })}`;
const CALLBACK = { channel: "linkauth", login: SiteL.callbackLogin() } as const;
const ASSERTION = finalizeEvent(
  { ...SiteL.callbackLogin().template, created_at: 1_700_000_000 },
  makeIdentity().secretKey,
);
const SHOP_DOMAIN = { ...SiteL.callbackLogin().domain, callbacks: [] };
describe("describeSiteLogin", () => {
  it.each([
    "&perms=sign_event%3A24139&url=not%20a%20url",
    URL_Q,
    `&perms=sign_event${URL_Q}`,
    `&perms=sign_event%3A22242${URL_Q}`,
  ])("has no audience for %s", (q) =>
    expect(LM.describeSiteLogin(relayLogin(q)).audience).toBeNull(),
  );
  it("announces a device link only for explicit permission", () => {
    const req = relayLogin(
      `&perms=sign_event%3A24139%2Csign_event%3A24138${URL_Q}&name=App`,
    );
    expect(LM.describeSiteLogin(req).linksDevice).toBe(true);
  });
});
describe("useSiteLogin", () => {
  const latest: { current: RS.SiteLoginResult | null } = { current: null };
  const navigate = vi.fn<(url: string) => void>();
  const resolve = vi.fn<(t: string) => Promise<Signer.ResolveLinkauthResult>>();
  const fetchDomain = vi.fn<(o: string) => Promise<Signer.FetchDomainResult>>();
  const mount = () => {
    const H = () => {
      const r = RS.useSiteLogin({
        fetchDomain,
        isRelayUrl,
        navigate,
        resolve,
        setStatus: vi.fn(),
        t: (k) => k,
      });
      useEffect(() => {
        latest.current = r;
      });
      return null;
    };
    return renderIntoDocument(
      <RegistryContext.Provider value={AtomRegistry.make()}>
        <H />
      </RegistryContext.Provider>,
    );
  };
  const step = (fn: (s: RS.SiteLoginResult) => unknown) =>
    act(async () => void (await fn(latest.current!)));
  beforeEach(() => {
    vi.useFakeTimers();
    fetchDomain.mockResolvedValue({ ok: false, reason: "unreachable" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    latest.current = null;
  });
  it("refuses relay login when origin publishes domain doc and keeps secret out of logs", async () => {
    let answer: (r: Signer.FetchDomainResult) => void = () => {};
    fetchDomain.mockReturnValue(
      new Promise((r) => {
        answer = r;
      }),
    );
    const v = await mount();
    await step((s) => void s.requestSiteLoginConfirmation(RELAY));
    expect(latest.current?.pendingSiteLoginConfirmation).toEqual({
      channel: "checking",
      origin: "https://example.com",
    });
    await act(async () => answer({ ok: true, domain: SHOP_DOMAIN }));
    expect(latest.current?.pendingSiteLoginConfirmation).toEqual({
      channel: "refused",
      origin: "https://example.com",
      reason: "linkauth-available",
    });
    await step((s) => s.confirmSiteLogin());
    expect(mocks.logIn).not.toHaveBeenCalled();
    expect(mocks.report.mock.calls.map(([r]) => r.tag)).toEqual([
      "nostrConnectLogin.refused",
    ]);
    expect(mocks.report.mock.calls[0]?.[0].links).toEqual({
      pubkey: RELAY.channel === "relay" ? RELAY.request.clientPubkey : "",
    });
    expect(JSON.stringify(mocks.report.mock.calls)).not.toContain("s3cr3t");
    await v.unmount();
  });
  it("does not approve unsupported relay and keeps signed callback out of logs", async () => {
    const v = await mount();
    await step((s) => s.requestSiteLoginConfirmation(UNSUPPORTED));
    await step((s) => s.confirmSiteLogin());
    expect(fetchDomain).not.toHaveBeenCalled();
    expect(mocks.logIn).not.toHaveBeenCalled();
    expect(latest.current?.siteLoginIsDone).toBe(false);
    mocks.sign.mockResolvedValue(Exit.succeed(ASSERTION));
    await step((s) => s.requestSiteLoginConfirmation(CALLBACK));
    await step((s) => s.confirmSiteLogin());
    const rows = JSON.stringify(mocks.report.mock.calls);
    expect(rows).not.toContain(ASSERTION.sig);
    expect(rows).toContain(SiteL.NONCE);
    await v.unmount();
  });
  it.each<[string, Signer.ResolveLinkauthResult]>([
    [
      "unverified-domain",
      { ok: false, reason: "unverified-domain", detail: "unreachable" },
    ],
    ["callback-not-listed", { ok: false, reason: "callback-not-listed" }],
    ["malformed-link", { ok: false, reason: "malformed-link" }],
  ])("refuses #linkauth %s without approving", async (reason, result) => {
    resolve.mockResolvedValue(result);
    const v = await mount();
    await step((s) => s.requestLinkauthLogin(CB_LINK));
    expect(latest.current?.pendingSiteLoginConfirmation).toEqual({
      channel: "refused",
      origin: SiteL.SHOP,
      reason,
    });
    await step((s) => s.confirmSiteLogin());
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(latest.current?.siteLoginIsDone).toBe(false);
    expect(mocks.report.mock.calls[0]?.[0]).toMatchObject({
      tag: "linkauthLogin.resolved",
      payload: { origin: SiteL.SHOP, outcome: reason },
    });
    await step((s) => s.closeSiteLoginConfirmation());
    expect(latest.current?.pendingSiteLoginConfirmation).toBeNull();
    await v.unmount();
  });
});
