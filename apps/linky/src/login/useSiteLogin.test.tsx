import type {
  FetchDomainResult,
  ResolveLinkauthResult,
} from "@linky-fit/linkauth/signer";
import {
  NostrConnectLoginReceipt,
  parseNostrConnectUri,
  type NostrConnectRequest,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Exit } from "effect";
import { finalizeEvent } from "nostr-tools";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteLoginRequest } from "@linky-fit/linky-core/lib/siteLogin";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import type { ReactElement } from "react";
import { renderIntoDocument } from "../../test/renderIntoDocument";

const renderInRegistry = (
  element: ReactElement,
  registry = AtomRegistry.make(),
) =>
  renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      {element}
    </RegistryContext.Provider>,
  );
import {
  CALLBACK_URL,
  NONCE,
  SHOP,
  callbackLogin,
  linkauthFragment,
} from "../../test/siteLoginFixtures";

const { deliverMock, logInMock, reportAppLogMock, signMock } = vi.hoisted(
  () => ({
    deliverMock: vi.fn(),
    logInMock:
      vi.fn<
        (
          request: NostrConnectRequest,
        ) => Promise<Exit.Exit<NostrConnectLoginReceipt, { _tag: string }>>
      >(),
    reportAppLogMock:
      vi.fn<
        (row: {
          tag: string;
          payload: unknown;
          links?: Record<string, unknown>;
        }) => void
      >(),
    signMock: vi.fn(),
  }),
);

type SignerJob = { readonly sign: unknown } | { readonly deliver: unknown };

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => {
  const commands = {
    nostrConnectLogin: logInMock,
    run: (job: SignerJob) =>
      "sign" in job ? signMock(job.sign) : deliverMock(job.deliver),
  };
  return {
    ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
    useLinkstrCommands: () => commands,
  };
});
vi.mock("@linky-fit/linky-core/lib/siteLoginSigner", () => ({
  deliverSiteLogin: (delivery: unknown): SignerJob => ({ deliver: delivery }),
  signSiteLoginAsIdentity: (template: unknown): SignerJob => ({
    sign: template,
  }),
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: reportAppLogMock,
}));

import {
  useSiteLogin,
  type SiteLoginResult,
} from "@linky-fit/linky-core/react/login/useSiteLogin";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { appConfig } from "../platform/config";

const { isRelayUrl } = makeNostrRelays(appConfig.nostrRelays);

const parsed = parseNostrConnectUri(
  `nostrconnect://${makeIdentity().pubkey}?relay=wss%3A%2F%2Frelay.example.com&secret=s3cr3t&name=Example&url=https%3A%2F%2Fexample.com&perms=sign_event%3A24139`,
);
if (!parsed) throw new Error("fixture URI did not parse");
const RELAY: SiteLoginRequest = { channel: "relay", request: parsed };
const UNSUPPORTED_RELAY: SiteLoginRequest = {
  channel: "relay",
  request: { ...parsed, perms: [] },
};

const CALLBACK_LINK = `https://app.linky.fit/#${linkauthFragment({ cb: CALLBACK_URL })}`;
const CALLBACK = { channel: "linkauth", login: callbackLogin() } as const;
const ASSERTION = finalizeEvent(
  { ...callbackLogin().template, created_at: 1_700_000_000 },
  makeIdentity().secretKey,
);

const SHOP_DOMAIN = { ...callbackLogin().domain, callbacks: [] };

const t = (key: string) => key;

describe("useSiteLogin", () => {
  const latest: { current: SiteLoginResult | null } = { current: null };
  const setStatus = vi.fn();
  const navigate = vi.fn<(url: string) => void>();
  const handOff = vi.fn<(url: string) => Promise<void>>();
  const resolve = vi.fn<(text: string) => Promise<ResolveLinkauthResult>>();
  const fetchDomain = vi.fn<(origin: string) => Promise<FetchDomainResult>>();

  function Harness({
    awaitsHandOff = false,
  }: {
    awaitsHandOff?: boolean;
  }): null {
    const result = useSiteLogin({
      fetchDomain,
      ...(awaitsHandOff ? { handOff } : {}),
      isRelayUrl,
      navigate,
      resolve,
      setStatus,
      t,
    });
    useEffect(() => {
      latest.current = result;
    });
    return null;
  }

  const request = async (login: SiteLoginRequest) => {
    await act(async () => {
      await latest.current?.requestSiteLoginConfirmation(login);
    });
  };
  const confirm = async (login: SiteLoginRequest) => {
    await request(login);
    await act(async () => {
      await latest.current?.confirmSiteLogin();
    });
  };
  const requestLink = async (text: string) => {
    await act(async () => {
      await latest.current?.requestLinkauthLogin(text);
    });
  };
  /** Starts a relay request without waiting for the origin's document. */
  const startRequest = async (login: SiteLoginRequest) => {
    await act(async () => {
      void latest.current?.requestSiteLoginConfirmation(login);
    });
  };
  const deferredDomain = () => {
    let settle: (result: FetchDomainResult) => void = () => undefined;
    fetchDomain.mockReturnValue(
      new Promise((resolvePromise) => {
        settle = resolvePromise;
      }),
    );
    return (result: FetchDomainResult) => act(async () => settle(result));
  };
  const confirmCurrent = async () => {
    await act(async () => {
      await latest.current?.confirmSiteLogin();
    });
  };
  const pending = () => latest.current?.pendingSiteLoginConfirmation;
  const close = async () => {
    await act(async () => {
      latest.current?.closeSiteLoginConfirmation();
    });
  };
  const tags = () => reportAppLogMock.mock.calls.map(([row]) => row.tag);

  beforeEach(() => {
    vi.useFakeTimers();
    fetchDomain.mockResolvedValue({ ok: false, reason: "unreachable" });
    handOff.mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    latest.current = null;
  });

  describe("over relays", () => {
    it("refuses a login to an origin that publishes a domain document", async () => {
      const answer = deferredDomain();
      const rendered = await renderInRegistry(<Harness />);

      await startRequest(RELAY);
      expect(pending()).toEqual({
        channel: "checking",
        origin: "https://example.com",
      });

      await answer({ ok: true, domain: SHOP_DOMAIN });

      expect(pending()).toEqual({
        channel: "refused",
        origin: "https://example.com",
        reason: "linkauth-available",
      });
      await confirmCurrent();
      expect(logInMock).not.toHaveBeenCalled();
      expect(tags()).toEqual(["nostrConnectLogin.refused"]);
      expect(reportAppLogMock.mock.calls[0]?.[0].links).toEqual({
        pubkey: RELAY.request.clientPubkey,
      });
      expect(JSON.stringify(reportAppLogMock.mock.calls)).not.toContain(
        RELAY.request.secret,
      );

      await rendered.unmount();
    });

    it("does not approve a request that is not a supported login", async () => {
      const rendered = await renderInRegistry(<Harness />);

      await confirm(UNSUPPORTED_RELAY);

      expect(fetchDomain).not.toHaveBeenCalled();
      expect(logInMock).not.toHaveBeenCalled();
      expect(latest.current?.siteLoginIsDone).toBe(false);

      await rendered.unmount();
    });
  });

  describe("resolving a #linkauth link", () => {
    it.each([
      [
        "unverified-domain",
        {
          ok: false,
          reason: "unverified-domain",
          detail: "unreachable",
        } as const,
      ],
      [
        "callback-not-listed",
        { ok: false, reason: "callback-not-listed" } as const,
      ],
      ["malformed-link", { ok: false, reason: "malformed-link" } as const],
    ])("refuses %s without any way to approve", async (reason, result) => {
      resolve.mockResolvedValue(result);
      const rendered = await renderInRegistry(<Harness />);

      await requestLink(CALLBACK_LINK);

      expect(pending()).toEqual({ channel: "refused", origin: SHOP, reason });
      await confirmCurrent();
      expect(signMock).not.toHaveBeenCalled();
      expect(deliverMock).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(latest.current?.siteLoginIsDone).toBe(false);
      expect(tags()).toEqual(["linkauthLogin.resolved"]);
      expect(reportAppLogMock.mock.calls[0]?.[0].payload).toMatchObject({
        origin: SHOP,
        outcome: reason,
      });

      await close();
      expect(pending()).toBeNull();
      expect(navigate).not.toHaveBeenCalled();

      await rendered.unmount();
    });
  });

  describe("through a callback", () => {
    it("keeps the signed event out of the inspector", async () => {
      signMock.mockResolvedValue(Exit.succeed(ASSERTION));
      const rendered = await renderInRegistry(<Harness />);

      await confirm(CALLBACK);

      const rows = JSON.stringify(reportAppLogMock.mock.calls);
      expect(rows).not.toContain(ASSERTION.sig);
      expect(rows).toContain(NONCE);

      await rendered.unmount();
    });
  });
});
