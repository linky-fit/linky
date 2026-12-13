import * as LA from "@linky-fit/linkauth/signer";
import { linkauthAudience, type RelayUrl } from "@linky-fit/linkstr";
import { useAtom, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Exit, Option } from "effect";
import { useEffect, useRef } from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import * as SL from "../../lib/siteLogin";
import * as Signer from "../../lib/siteLoginSigner";
import * as C from "../../state/shell/confirmations";

const FAIL: Partial<Record<string, I18nKey>> = {
  LinkstrNotConfigured: "siteLoginUnavailable",
  NostrConnectAckNotDelivered: "siteLoginUnreachable",
  NostrConnectRelaysUnreachable: "siteLoginUnreachable",
  NostrConnectRequestRefused: "siteLoginRefused",
  NostrConnectTimedOut: "siteLoginTimedOut",
  SiteLoginNotDelivered: "siteLoginUnreachable",
};
type Rec = Record<string, unknown>;
type Links = Record<string, string>;
type Req = SL.SiteLoginRequest;
export type SiteLoginResult = ReturnType<typeof useSiteLogin>;
const logL = (l: Req, ev: string, tpl: string, ex?: Rec, el?: Links) => {
  const { audience, name } = SL.describeSiteLogin(l);
  let links: Links;
  let p: Rec;
  let tag = "nostrConnectLogin";
  if (l.channel === "linkauth") {
    const { delivery: d, domain: dm, nonce } = l.login;
    tag = "linkauthLogin";
    links = { linkauthNonce: nonce };
    p = { audience, name, delivery: d.kind, relays: dm.relays.length };
  } else {
    const { clientPubkey, image, perms, relays, url } = l.request;
    links = { pubkey: clientPubkey };
    p = { name, url, image, perms, relays };
  }
  const summary = tpl.replace("{s}", audience ?? name ?? "an unnamed site");
  reportAppLog({
    tag: `${tag}.${ev}`,
    summary,
    links: { ...links, ...el },
    payload: { ...p, ...ex },
  });
};
const logR = (r: LA.ResolveLinkauthResult, o: string | null, n?: string) => {
  const summary = r.ok
    ? `Verified ${o ?? "site"}`
    : `Refused login link: ${r.reason}`;
  const payload = r.ok
    ? {
        origin: o,
        outcome: "verified",
        name: r.login.domain.name,
        relays: r.login.domain.relays.length,
        delivery: r.login.delivery.kind,
      }
    : { origin: o, outcome: r.reason, detail: r.detail };
  reportAppLog({
    tag: "linkauthLogin.resolved",
    summary,
    links: n ? { linkauthNonce: n } : {},
    payload,
  });
};
export const useSiteLogin = (s: {
  fetchDomain?: (origin: string) => Promise<LA.FetchDomainResult>;
  isRelayUrl: (url: string) => url is RelayUrl;
  navigate: (url: string) => void;
  handOff?: (url: string) => Promise<void>;
  resolve?: (text: string) => Promise<LA.ResolveLinkauthResult>;
  setStatus: (status: string | null) => void;
  t: Translate;
}) => {
  const cmds = useLinkstrCommands();
  const [p, setP] = useAtom(C.pendingSiteLoginAtom);
  const [busy, setB] = useAtom(C.siteLoginBusyAtom);
  const [done, setD] = useAtom(C.siteLoginDoneAtom);
  const resRef = useRef(0);
  const tm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(tm.current), []);
  const offer = (l: Req, ex?: Rec) =>
    void (logL(l, "requested", "Login requested by {s}", ex), setP(l));
  return {
    pendingSiteLoginConfirmation: p,
    siteLoginIsBusy: busy,
    siteLoginIsDone: done,
    requestSiteLoginConfirmation: async (l: Req) => {
      const res = ++resRef.current;
      const o = l.channel === "relay" ? linkauthAudience(l.request) : null;
      if (o === null) return offer(l);
      setP({ channel: "checking", origin: o });
      const pub = await (s.fetchDomain ?? LA.fetchDomainDocument)(o);
      if (res !== resRef.current) return;
      if (!pub.ok) return offer(l, { domainDocument: pub.reason });
      const why = `Refused a Nostr Connect login to ${o}: it supports Linky login`;
      logL(l, "refused", why, { domainName: pub.domain.name });
      setP({ channel: "refused", origin: o, reason: "linkauth-available" });
    },
    requestLinkauthLogin: async (text: string) => {
      if (!LA.isLinkauthLink(text)) return;
      const res = ++resRef.current;
      const link = LA.parseLinkauthLink(text);
      const o = link?.audience ?? null;
      if (o !== null) setP({ channel: "checking", origin: o });
      const r = await (s.resolve ?? LA.resolveLinkauthLink)(text);
      if (res !== resRef.current) return;
      logR(r, o, link?.nonce);
      if (r.ok) return offer({ channel: "linkauth", login: r.login });
      const reason =
        r.reason === "not-a-linkauth-link" ? "malformed-link" : r.reason;
      setP({ channel: "refused", origin: o, reason });
    },
    closeSiteLoginConfirmation: () => {
      if (busy || done || !p) return;
      resRef.current += 1;
      setP(null);
      if (p.channel !== "linkauth") return;
      logL(p, "denied", "Login denied for {s}");
      const d = p.login.delivery;
      if (d.kind === "callback")
        s.navigate(LA.buildCallbackUrl(d.url, "denied"));
    },
    confirmSiteLogin: async () => {
      if (!p || busy || done) return;
      if (p.channel === "checking" || p.channel === "refused") return;
      if (SL.describeSiteLogin(p).audience === null) return;
      const ok = (ex: Rec, el?: Links, after?: () => void) => {
        setB(false);
        clearTimeout(tm.current);
        setD(true);
        tm.current = setTimeout(() => (setD(false), setP(null)), 2400);
        logL(p, "approved", "Login sent to {s}", ex, el);
        after?.();
      };
      const no = (cause: Cause.Cause<{ _tag: string }>) => {
        setB(false);
        const e = Option.getOrNull(Cause.findErrorOption(cause));
        const key = (e && FAIL[e._tag]) ?? "siteLoginFailed";
        s.setStatus(`${s.t("errorPrefix")}: ${s.t(key)}`);
        logL(p, "failed", "Login failed at {s}", {
          error: e ?? Cause.pretty(cause),
        });
      };
      setB(true);
      if (p.channel === "relay") {
        const ex = await cmds.nostrConnectLogin(p.request);
        if (!Exit.isSuccess(ex)) return no(ex.cause);
        const { signedKind, authorizedDevice } = ex.value;
        return ok({ signedKind, authorizedDevice });
      }
      const { delivery: d, template } = p.login;
      const sg = await cmds.run(Signer.signSiteLoginAsIdentity(template));
      if (!Exit.isSuccess(sg)) return no(sg.cause);
      if (d.kind === "callback") {
        const url = LA.buildCallbackUrl(d.url, sg.value);
        if (!s.handOff) return ok({}, undefined, () => s.navigate(url));
        try {
          await s.handOff(url);
          return ok({});
        } catch {
          return no(Cause.fail({ _tag: "SiteLoginHandoffFailed" }));
        }
      }
      const req = { assertion: sg.value, isRelayUrl: s.isRelayUrl, ...d };
      const sn = await cmds.run(Signer.deliverSiteLogin(req));
      if (!Exit.isSuccess(sn)) return no(sn.cause);
      const rs = sn.value.results.map((x) => ({
        accepted: x.accepted,
        relay: x.relay,
      }));
      ok({ results: rs }, { wrap: sn.value.wrapId });
    },
  };
};
