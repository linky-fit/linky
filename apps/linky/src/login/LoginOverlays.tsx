import type { LnurlAuthAction, LnurlAuthPreview } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import * as LM from "@linky-fit/linky-core/lib/misc";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session";
import * as SSh from "@linky-fit/linky-core/state/shell";
import { formatShortNpub } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import * as R from "react";
import { useSingleFlight } from "../wallet/hooks";
type Phase = "confirm" | "busy" | "done";
type Identity = {
  name: string | null;
  npub: string | null;
  picture: string | null;
};
type Common = {
  onClose: () => void;
  onConfirm: () => Promise<void>;
  phase: Phase;
  t: Translate;
};
const h = R.createElement;
const pop = { opacity: 0, scale: UI.enterScale.pop } as const;
const noop = () => {};
const phaseOf = (b: boolean, d: boolean): Phase =>
  d ? "done" : b ? "busy" : "confirm";
const withSite = (s: string, site: string | null) =>
  s.replaceAll("{site}", site ?? "");
const ico = (
  name: UI.IconName,
  size: "sm" | "xl",
  color: "$accent" | "$accentText" | "$colorMuted",
) => h(UI.Icon, { name, size, color });
const cap = (s: string, p?: R.ComponentProps<typeof UI.Text>) =>
  h(UI.Text, { variant: "caption", color: "$colorMuted", ...p }, s);
const centered = (s: string, p?: R.ComponentProps<typeof UI.Text>) =>
  h(UI.Text, { textAlign: "center", ...p }, s);
const REFUSAL: Record<LM.SiteLoginRefusal, readonly [I18nKey, I18nKey]> = {
  "unverified-domain": ["siteLoginCannotVerify", "siteLoginCannotVerifyHint"],
  "callback-not-listed": [
    "siteLoginCallbackNotListed",
    "siteLoginCallbackNotListedHint",
  ],
  "malformed-link": ["siteLoginInvalidLink", "siteLoginInvalidLinkHint"],
  "linkauth-available": [
    "siteLoginSupportsLinky",
    "siteLoginSupportsLinkyHint",
  ],
};
const LNURL_DONE: Record<LnurlAuthAction, I18nKey> = {
  auth: "lnurlAuthDoneAuth",
  link: "lnurlAuthDoneLink",
  login: "lnurlAuthDoneLogin",
  register: "lnurlAuthDoneRegister",
};
function IconRing({
  icon,
  image,
}: {
  icon: UI.IconName;
  image?: string | null;
}) {
  const [failed, setFailed] = R.useState<string>();
  const ring = {
    width: "$hero",
    height: "$hero",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "$pill",
    borderWidth: UI.border.emphasis,
    borderColor: "$accent",
    overflow: "hidden",
    marginBottom: "$sm",
  } as const;
  return h(
    UI.Stack,
    ring,
    image != null && image !== failed
      ? h(UI.Image, {
          src: image,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          "aria-hidden": true,
          onError: () => setFailed(image),
        })
      : ico(icon, "xl", "$accent"),
  );
}
const notice = (
  icon: UI.IconName,
  title: string,
  hint?: string,
  o?: { extra?: R.ReactNode; status?: boolean; popIn?: boolean },
) =>
  h(
    UI.Stack,
    {
      key: o?.popIn ? "done" : "notice",
      alignItems: "center",
      gap: "$sm",
      transition: o?.popIn ? "slow" : null,
      enterStyle: o?.popIn ? pop : null,
    },
    h(IconRing, { icon }),
    centered(title, {
      variant: "heading",
      role: o?.status || o?.popIn ? "status" : undefined,
      "aria-live": o?.popIn ? "assertive" : undefined,
    }),
    o?.status && h(UI.Spinner, { accessibilityLabel: title }),
    o?.extra,
    hint && cap(hint, { textAlign: "center" }),
  );
const infoRow = (icon: UI.IconName, text: string, key: string) =>
  h(
    UI.Row,
    { key, alignItems: "flex-start", gap: "$sm" },
    ico(icon, "sm", "$colorMuted"),
    cap(text, { flex: 1 }),
  );
const loginDlg = (
  testID: string,
  title: string,
  actions: R.ReactNode,
  body: R.ReactNode,
) =>
  h(
    UI.Dialog,
    { open: true, testID, onOpenChange: noop, title, hideTitle: true, actions },
    body,
  );
function ConfirmShell(
  p: Common & {
    testID: string;
    title: string;
    okLabel: (busy: boolean) => string | null;
    cancelLabel: string;
    body: R.ReactNode;
  },
) {
  const confirm = useSingleFlight(p.onConfirm);
  const done = p.phase === "done";
  const busy = p.phase === "busy" || confirm.busy;
  const ok = p.okLabel(busy);
  const actions = done
    ? null
    : h(
        R.Fragment,
        null,
        ok !== null &&
          h(
            UI.Button,
            {
              loading: busy,
              testID: "login-confirm",
              onPress: () => void confirm.run(),
            },
            ok,
          ),
        h(
          UI.Button,
          { variant: "secondary", disabled: busy, onPress: p.onClose },
          p.cancelLabel,
        ),
      );
  return loginDlg(p.testID, p.title, actions, p.body);
}
function ApprovalDialog(
  p: Common & { identity: Identity; login: LM.SiteLoginRequest },
) {
  const { identity, login, phase, t } = p;
  const done = phase === "done";
  const { audience, fromOtherScreen, image, linksDevice, name, verified } =
    LM.describeSiteLogin(login);
  const title = done
    ? withSite(t("siteLoginDone"), audience)
    : (audience ?? t("siteLoginUnsupported"));
  const doneHint: I18nKey =
    login.channel === "relay"
      ? "siteLoginDoneHint"
      : login.login.delivery.kind === "callback"
        ? "siteLoginDoneReturning"
        : "siteLoginDoneOtherDevice";
  const shortNpub = identity.npub ? formatShortNpub(identity.npub) : null;
  const displayName = identity.name ?? shortNpub ?? "?";
  const pill = h(UI.Pill, {
    size: "sm",
    tone: verified ? "accent" : "neutral",
    leading: ico(
      verified ? "ShieldCheck" : "ShieldAlert",
      "sm",
      verified ? "$accentText" : "$colorMuted",
    ),
    label: t(verified ? "siteLoginVerified" : "siteLoginUnverified"),
  });
  const header = h(
    UI.Stack,
    { alignItems: "center", gap: "$xs" },
    h(IconRing, { icon: "KeyRound", image: verified ? image : null }),
    h(UI.Text, { eyebrow: true }, t("siteLoginTo")),
    centered(audience ?? "", {
      variant: "title",
      wordWrap: "break-word",
      testID: "site-login-origin",
    }),
    h(UI.Row, { justifyContent: "center", marginTop: "$xs" }, pill),
    name &&
      h(
        UI.Stack,
        { alignItems: "center", marginTop: "$sm" },
        centered(name, { variant: "label", bold: true }),
        cap(t("siteLoginNameClaim"), { textAlign: "center" }),
      ),
  );
  const card = h(
    UI.Card,
    { backgroundColor: "$surfaceRaised", gap: "$sm", padding: "$md" },
    h(UI.Text, { eyebrow: true }, t("siteLoginAs")),
    h(
      UI.Row,
      null,
      h(UI.Avatar, { name: displayName, uri: identity.picture ?? undefined }),
      h(
        UI.Stack,
        { flex: 1, minWidth: 0 },
        h(UI.Text, { bold: true, numberOfLines: 1 }, displayName),
        identity.name &&
          shortNpub &&
          cap(shortNpub, { mono: true, numberOfLines: 1 }),
      ),
    ),
    cap(withSite(t("siteLoginRevealsProfile"), audience)),
  );
  const body = done
    ? notice("LockOpen", title, t(doneHint), { popIn: true })
    : audience === null
      ? notice("ShieldAlert", title, t("siteLoginUnsupportedHint"))
      : h(
          UI.Stack,
          { key: "confirm", gap: "$lg" },
          header,
          card,
          linksDevice &&
            infoRow(
              "Smartphone",
              withSite(t("siteLoginLinksDevice"), audience),
              "l",
            ),
          infoRow("ShieldCheck", withSite(t("siteLoginShares"), audience), "s"),
          fromOtherScreen &&
            infoRow(
              "ShieldAlert",
              withSite(
                t(verified ? "siteLoginCheckAddress" : "siteLoginStartedHere"),
                audience,
              ),
              "o",
            ),
        );
  const okLabel = (busy: boolean) =>
    audience === null
      ? null
      : t(
          busy
            ? "siteLoginWaiting"
            : linksDevice
              ? "siteLoginConfirmDevice"
              : "siteLoginConfirm",
        );
  return h(ConfirmShell, {
    ...p,
    testID: "site-login-confirm",
    title,
    okLabel,
    cancelLabel: t(audience === null ? "close" : "payCancel"),
    body,
  });
}
function LnurlAuthDialog(p: Common & { confirmation: LnurlAuthPreview }) {
  const { confirmation: c, phase, t } = p;
  const done = phase === "done";
  const title = done ? t(LNURL_DONE[c.action]) : c.domain;
  const body = done
    ? notice("LockOpen", title, t("lnurlAuthDoneHint"), {
        popIn: true,
        extra: centered(c.domain, { bold: true, color: "$accentText" }),
      })
    : h(
        UI.Stack,
        { key: "pending", alignItems: "center", gap: "$sm" },
        h(IconRing, { icon: "Lock" }),
        centered(title, { bold: true }),
      );
  return h(ConfirmShell, {
    ...p,
    testID: "lnurl-auth-confirm",
    title,
    okLabel: () => t("lnurlAuthConfirm"),
    cancelLabel: t("payCancel"),
    body,
  });
}
export function LoginOverlay() {
  const { t } = useTranslation();
  const cmds = useAtomValue(SSh.loginCommandsAtom);
  const lnurl = useAtomValue(SSh.pendingLnurlAuthAtom);
  const lnurlPhase = phaseOf(
    useAtomValue(SSh.lnurlAuthBusyAtom),
    useAtomValue(SSh.lnurlAuthDoneAtom),
  );
  const site = useAtomValue(SSh.pendingSiteLoginAtom);
  const sitePhase = phaseOf(
    useAtomValue(SSh.siteLoginBusyAtom),
    useAtomValue(SSh.siteLoginDoneAtom),
  );
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName: name, effectiveProfilePicture: picture } =
    useEffectiveProfile();
  if (cmds === null) return null;
  const closeSite = () => cmds.read().closeSiteLoginConfirmation();
  if (site) {
    if (site.channel === "checking" || site.channel === "refused") {
      const chk = site.channel === "checking";
      const [tk, hk] = chk
        ? (["siteLoginChecking", "siteLoginCheckingHint"] as const)
        : REFUSAL[site.reason];
      const title = withSite(t(tk), site.origin);
      return loginDlg(
        "site-login-confirm",
        title,
        h(
          UI.Button,
          { variant: "secondary", onPress: closeSite },
          t(chk ? "payCancel" : "close"),
        ),
        notice(
          chk ? "KeyRound" : "ShieldAlert",
          title,
          withSite(t(hk), site.origin),
          { status: chk },
        ),
      );
    }
    return h(ApprovalDialog, {
      identity: { name, npub, picture },
      login: site,
      onClose: closeSite,
      onConfirm: () => cmds.read().confirmSiteLogin(),
      phase: sitePhase,
      t,
    });
  }
  if (lnurl)
    return h(LnurlAuthDialog, {
      confirmation: lnurl,
      onClose: () => cmds.read().closeLnurlAuthConfirmation(),
      onConfirm: () => cmds.read().confirmLnurlAuth(),
      phase: lnurlPhase,
      t,
    });
  return null;
}
