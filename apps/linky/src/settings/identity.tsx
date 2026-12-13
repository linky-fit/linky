import * as Linkstr from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import { runWrite } from "@linky-fit/linky-core/lib/misc";
import { SecretsNotSaved } from "@linky-fit/linky-core/platform";
import { useMessagesCommands } from "@linky-fit/linky-core/react/messages";
import * as R from "@linky-fit/linky-core/react/misc";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile";
import {
  contactsOnboardingHasBackedUpKeysAtom,
  myProfileMetadataAtom,
} from "@linky-fit/linky-core/state/contacts";
import * as Relays from "@linky-fit/linky-core/state/messages";
import * as SSes from "@linky-fit/linky-core/state/session";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Effect, Exit } from "effect";
import * as Clipboard from "expo-clipboard";
import * as React from "react";
import * as Beacon from "../beacon/identityChange";
import { readClipboardText, useCopyText } from "../contacts/helpers";
import { identitySwitchPause } from "../e2e/identitySwitchPause";
import * as Links from "../links/pendingLinks";
import { AppScreen } from "../navigation/AppScreen";
import { triggerPasswordManagerSeedSave } from "../platform/device";
import { deviceSecretStore } from "../platform/storage";
import {
  switchStoredIdentity,
  type SyncedIdentityWrite,
} from "./identity/storedIdentitySwitch";
const h = React.createElement;
const { useEffect, useMemo, useRef, useState } = React;
const { useAtom, useAtomSet, useAtomValue: useV, useLinkstrCommands } = LR;
type N = React.ReactNode;
type Id = { readonly nsec: string; readonly npub: string };
type Prev = {
  readonly ln: string;
  readonly name: string;
  readonly npub: string;
  readonly pic: string | null;
};
type Choice = SSes.IdentityProfileSource;
type Target = SSes.IdentitySwitchTarget;
type SwitchCheck = Awaited<
  ReturnType<typeof LCon.checkIdentityForSwitch>
>["check"];
const idOf = (nsec: string | null): Id | null => {
  const raw = (nsec ?? "").trim();
  const sk = raw ? Linkstr.decodeNsec(raw) : null;
  return sk === null
    ? null
    : { nsec: raw, npub: Linkstr.encodeNpub(Linkstr.derivePubkey(sk)) };
};
const prevOf = (npub: string, m: Linkstr.ProfileMetadata) => ({
  npub,
  ln: LCon.getContactPublicProfile(npub, m).lnAddress,
  name: U.getBestNostrName(m),
  pic: LCon.getProfilePictureUrl(m),
});
const log = (
  tag: string,
  summary: string,
  payload: Record<string, unknown>,
  pubkey?: Linkstr.Pubkey,
) =>
  reportAppLog({
    tag,
    summary,
    payload,
    ...(pubkey ? { links: { pubkey } } : {}),
  });
const btn = (label: string, onPress: () => void, p?: UI.ButtonProps) =>
  h(UI.Button, { onPress, ...p }, label);
const smBtn = (
  label: string,
  onPress: () => void,
  icon: UI.IconName,
  variant: "secondary" | "danger" | "ghost",
  testID?: string,
  disabled?: boolean,
) => btn(label, onPress, { size: "sm", variant, icon, testID, disabled });
const txt = (c: N, p?: React.ComponentProps<typeof UI.Text>) =>
  h(UI.Text, p ?? null, c);
const row = (p: React.ComponentProps<typeof UI.Row>, ...c: N[]) =>
  h(UI.Row, p, ...c);
const col = (p: React.ComponentProps<typeof UI.Stack>, ...c: N[]) =>
  h(UI.Stack, p, ...c);
const card = (p: React.ComponentProps<typeof UI.Card>, ...c: N[]) =>
  h(UI.Card, { gap: "$md", padding: "$md", ...p }, ...c);
const scr = (kind: "settingsMasterKeys" | "settingsNostrIdentity", ...c: N[]) =>
  h(AppScreen, { route: { kind } }, col({ gap: "$lg" }, ...c));
export function MasterKeysScreen() {
  const ref = UI.useTourTarget("copy-seed");
  const { t } = R.useTranslation();
  const toast = R.usePushToast();
  const seed = (
    SSes.sessionSecrets(useV(SSes.sessionAtom))?.slip39Seed ?? ""
  ).trim();
  const npub = useV(SSes.currentNpubAtom);
  const { effectiveProfileName } = useEffectiveProfile();
  const setBackedUp = useAtomSet(contactsOnboardingHasBackedUpKeysAtom);
  const [vis, setVis] = useState(false);
  const words = seed.split(/\s+/).filter(Boolean);
  const ok = words.length > 0;
  const copySeed = async () => {
    if (!ok) return toast(t("seedMissing"));
    if (!(await Clipboard.setStringAsync(seed).catch(() => false)))
      return toast(t("copyFailed"));
    setBackedUp(true);
    toast(t("seedCopied"));
  };
  const saveSeed = async () => {
    if (!ok) return toast(t("seedMissing"));
    const r = await triggerPasswordManagerSeedSave({
      displayName: effectiveProfileName ?? npub ?? "",
      password: seed,
    });
    const key =
      r === "saved"
        ? "onboardingBackupSaveRequested"
        : r === "unsupported"
          ? "onboardingBackupSaveUnavailable"
          : "onboardingBackupSaveFailed";
    toast(t(key));
  };
  const wordRow = (w: string, i: number) =>
    row(
      {
        key: i,
        flexBasis: "40%",
        flexGrow: 1,
        paddingVertical: "$xs",
        gap: "$sm",
      },
      txt(i + 1, {
        variant: "caption",
        color: "$colorMuted",
        minWidth: "$iconLg",
        textAlign: "right",
      }),
      txt(vis ? w : "****", {
        mono: true,
        variant: "label",
        color: vis ? "$colorStrong" : "$colorMuted",
      }),
    );
  const grid = row(
    {
      flexWrap: "wrap",
      rowGap: "$xs",
      columnGap: "$lg",
      padding: "$lg",
      borderRadius: "$card",
      backgroundColor: "$surface",
      testID: "seed-words",
    },
    ...words.map(wordRow),
  );
  const visLbl = t(vis ? "masterKeysHide" : "masterKeysShow");
  return scr(
    "settingsMasterKeys",
    ok ? grid : h(UI.EmptyState, { title: t("seedMissing") }),
    col(
      { gap: "$sm" },
      btn(t("onboardingBackupSave"), () => void saveSeed(), {
        icon: "ShieldCheck",
        testID: "seed-save",
        disabled: !ok,
      }),
      row(
        { gap: "$sm" },
        btn(visLbl, () => setVis((v) => !v), {
          flex: 1,
          variant: "secondary",
          icon: vis ? "EyeOff" : "Eye",
          testID: "seed-toggle",
          disabled: !ok,
        }),
        btn(t("copy"), () => void copySeed(), {
          flex: 1,
          variant: "secondary",
          icon: "Copy",
          testID: "seed-copy",
          ref,
          disabled: !ok,
        }),
      ),
    ),
  );
}
function ChoiceSheet(p: {
  pending: SSes.PendingIdentitySwitch;
  onAns: (s: Choice | null) => Promise<void>;
}) {
  const { t } = R.useTranslation();
  const [okBusy, setOkBusy] = useState(false);
  const [src, setSrc] = useState<Choice>("linky");
  const busy = okBusy || p.pending.phase === "switching";
  const np =
    p.pending.phase === "choosing" && p.pending.check.kind === "found"
      ? p.pending.check.metadata
      : null;
  const pv =
    p.pending.phase === "choosing"
      ? LCon.profileForIdentitySwitch({
          lightningAddress: p.pending.lightningAddress,
          linkyProfile: p.pending.linkyProfile,
          nostrProfile: np,
          source: src,
        })
      : null;
  const sn = U.formatShortNpub(p.pending.npub);
  const name = (pv && U.getBestNostrName(pv)) ?? sn;
  const confirm = () => {
    setOkBusy(true);
    void p.onAns(src).finally(() => setOkBusy(false));
  };
  const cancel = () => void p.onAns(null);
  const line = (icon: UI.IconName, v: string | undefined, muted?: boolean) =>
    row(
      { alignItems: "center", gap: "$sm" },
      h(UI.Icon, { name: icon, size: "sm", color: "$colorMuted" }),
      txt(v, {
        variant: "caption",
        flex: 1,
        numberOfLines: 1,
        color: muted ? "$colorMuted" : "$color",
      }),
    );
  const title = t("identityProfileChoiceTitle");
  const opts: { value: Choice; label: string }[] = [
    { value: "linky", label: t("identityProfileUseLinky") },
    { value: "nostr", label: t("identityProfileUseNostr") },
  ];
  const body = pv
    ? h(
        React.Fragment,
        null,
        txt(
          t(
            np
              ? "identityProfileChoiceFound"
              : "identityProfileChoiceUnchecked",
          ),
          { variant: "body", color: "$colorSubtle" },
        ),
        np && (
          <UI.SegmentedControl
            accessibilityLabel={title}
            value={src}
            onValueChange={setSrc}
            options={opts}
          />
        ),
        card(
          {
            backgroundColor: "$surfaceRaised",
            testID: "identity-profile-preview",
          },
          row(
            {},
            h(UI.Avatar, {
              name,
              size: "lg",
              uri: LCon.getProfilePictureUrl(pv) ?? undefined,
            }),
            col(
              { flex: 1, minWidth: 0, gap: "$xs" },
              txt(name, { variant: "heading", numberOfLines: 1 }),
              txt(sn, {
                variant: "caption",
                mono: true,
                color: "$colorMuted",
                numberOfLines: 1,
              }),
            ),
          ),
          pv.about && txt(pv.about, { variant: "body" }),
          line("Zap", pv.lud16),
          line(
            "ShieldCheck",
            pv.nip05 ?? t("identityProfileNoHandle"),
            !pv.nip05,
          ),
        ),
        np &&
          txt(t("identityProfileAddressNote"), {
            variant: "caption",
            color: "$colorMuted",
          }),
        btn(t("identityProfileConfirm"), confirm, {
          loading: okBusy,
          testID: "identity-profile-confirm",
        }),
      )
    : row(
        { alignItems: "center", gap: "$sm", paddingVertical: "$lg" },
        h(UI.Spinner),
        txt(
          t(
            p.pending.phase === "checking"
              ? "identityProfileChecking"
              : "identityProfileSwitching",
          ),
          { variant: "body", color: "$colorSubtle", flex: 1 },
        ),
      );
  return h(
    UI.Sheet,
    { open: true, onOpenChange: (o) => !o && !busy && cancel(), title },
    col(
      { gap: "$lg", testID: "identity-profile-choice" },
      body,
      btn(t("identityProfileCancel"), cancel, {
        variant: "secondary",
        disabled: busy,
      }),
    ),
  );
}
function IdHead({ pv, actions }: { pv: Prev; actions?: N }) {
  const copy = useCopyText();
  const { t } = R.useTranslation();
  const cp = (lbl: string, val: string, shown: string) =>
    btn(shown, () => void copy(val), {
      variant: "ghost",
      size: "sm",
      icon: "Copy",
      maxWidth: "100%",
      accessibilityLabel: lbl,
    });
  const lnVal = pv.ln ? U.formatShortLightningAddress(pv.ln) : "";
  return row(
    { gap: "$md", alignItems: "flex-start" },
    h(UI.Avatar, { name: pv.name, uri: pv.pic ?? undefined }),
    col(
      { flex: 1, minWidth: 0, gap: "$xs", alignItems: "flex-start" },
      txt(pv.name, { variant: "heading", numberOfLines: 1 }),
      pv.ln && cp(t("lightningAddress"), pv.ln, lnVal),
      cp(`${t("copy")} ${t("npub")}`, pv.npub, U.formatShortNpub(pv.npub)),
      actions,
    ),
  );
}
const usePreview = (npub: string | null): Prev | null => {
  const { lang } = R.useTranslation();
  const { kv } = useV(SSes.platformAtom);
  const { fetchProfile } = useLinkstrCommands();
  const [got, setGot] = useState<ReturnType<typeof prevOf> | null>(null);
  useEffect(() => {
    if (!npub) return;
    let dead = false;
    void R.fetchAndCacheProfile(kv, fetchProfile, npub).then(
      (m) => !dead && m && setGot(prevOf(npub, m)),
    );
    return () => void (dead = true);
  }, [fetchProfile, kv, npub]);
  return useMemo(() => {
    if (!npub) return null;
    const def = LCon.deriveDefaultProfile(npub, lang);
    const cached = LCon.loadCachedProfile(kv, npub)?.metadata;
    const k = got?.npub === npub ? got : cached ? prevOf(npub, cached) : null;
    return {
      ln: k?.ln || def.lnAddress,
      name: k?.name ?? def.name,
      npub,
      pic: k?.pic ?? def.pictureUrl,
    };
  }, [got, kv, lang, npub]);
};
export function NostrIdentityScreen() {
  const { t } = R.useTranslation();
  const toast = R.usePushToast();
  const { kv, config: cfg, lifecycle } = useV(SSes.platformAtom);
  const sec = SSes.sessionSecrets(useV(SSes.sessionAtom));
  const curNsec = (sec?.nsec ?? "").trim();
  const seed = (sec?.slip39Seed ?? "").trim();
  const curNpub = useV(SSes.currentNpubAtom);
  const src = useV(SSes.nostrIdentitySourceAtom);
  const [pending, setPending] = useAtom(SSes.pendingIdentitySwitchAtom);
  const myProf = useV(myProfileMetadataAtom);
  const relayUrls = useV(Relays.nostrRelayUrlsAtom);
  const rec = useV(Relays.recommendedRelaysAtom);
  const { fetchProfile } = useLinkstrCommands();
  const idRepo = R.useIdentityRepository();
  const msgs = useMessagesCommands();
  const prof = useEffectiveProfile();
  const [derived, setDerived] = useState<Id | null>(null);
  const [attached, setAttached] = useState<Id | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  const nsecArm = R.useArmedAction(() => toast(t("sensitiveActionArmedHint")));
  const derArm = R.useArmedAction(() => toast(t("defaultIdentityArmedHint")));
  const remArm = R.useArmedAction(() => toast(t("deleteArmedHint")));
  useEffect(() => {
    let dead = false;
    void U.deriveNostrKeysFromSlip39(seed).then(
      (k) => !dead && setDerived(k ? idOf(k.nsec) : null),
    );
    void deviceSecretStore
      .read(U.NOSTR_ATTACHED_NSEC_STORAGE_KEY)
      .then((n) => !dead && setAttached(idOf(n)));
    return () => void (dead = true);
  }, [seed]);
  const publishNew = async (next: Id, meta: Linkstr.ProfileMetadata) => {
    const sk = Linkstr.decodeNsec(next.nsec);
    const nr = U.makeNostrRelays(cfg.nostrRelays);
    const relays = nr
      .withRecommendedNostrRelays(relayUrls, rec)
      .filter(nr.isRelayUrl);
    const pub = Effect.exit(
      Effect.flatMap(Linkstr.Profiles, (p) => p.publishProfile(meta)),
    );
    const ok =
      sk !== null &&
      (await Linkstr.runLinkstr(
        {
          secretKey: sk,
          readRelays: relays,
          writeRelays: relays,
          allowInsecureLocalhost: cfg.nostrRelays.allowInsecureLocalhostRelays,
        },
        pub,
      ).then(Exit.isSuccess, () => false));
    log(
      ok
        ? "identitySwitch.profilePublished"
        : "identitySwitch.profileNotPublished",
      ok
        ? "Published the profile under the identity being switched to"
        : "No relay took the profile of the identity being switched to",
      { npub: next.npub, relays: relays.length },
    );
    if (ok) LCon.saveCachedProfile(kv, next.npub, meta, U.nowSeconds());
    return ok;
  };
  const applySwitch = async (
    next: Id,
    target: Target,
    check: SwitchCheck,
    lightningAddress: string,
    linkyProfile: Linkstr.ProfileMetadata,
    choice: Choice,
  ) => {
    const meta = LCon.profileForIdentitySwitch({
      lightningAddress,
      linkyProfile,
      nostrProfile: check.kind === "found" ? check.metadata : null,
      source: choice,
    });
    const idSource = target === "custom" ? "custom" : "derived";
    const changedAtSec = Math.ceil(Date.now() / 1000);
    const attach =
      target === "custom"
        ? next.nsec
        : src === "custom"
          ? curNsec || null
          : null;
    const syncRow = (id: SyncedIdentityWrite) =>
      runWrite(idRepo.set(id)).then(({ ok }) => ok);
    let beaconBegan = false;
    try {
      const stored = await (async () => {
        if (!Links.forgetCachedLinkAtNextStart(kv, next.npub))
          throw new SecretsNotSaved([Links.FORGET_CACHED_LINK_STORAGE_KEY]);
        if (!(await publishNew(next, meta))) {
          toast(t("nostrKeySwitchProfilePublishFailed"));
          return false;
        }
        beaconBegan = true;
        if (!(await Beacon.stopBeaconBeforeIdentityChange(kv)))
          throw new Error("The beacon did not stop, so the identity stays.");
        await switchStoredIdentity(
          deviceSecretStore,
          kv,
          {
            nsec: next.nsec,
            source: idSource,
            switchedAtSec: target === "custom" ? changedAtSec : null,
            attach,
          },
          syncRow,
          identitySwitchPause,
        );
        return true;
      })().catch((error: unknown) => {
        log(
          "identitySwitch.notSaved",
          "The device did not keep the new identity; it stays on the old one",
          { error },
        );
        toast(
          `${t("errorPrefix")}: ${U.getUnknownErrorMessage(error, "unknown")}`,
        );
        return false;
      });
      if (!stored) {
        if (beaconBegan) Beacon.identityChangeAbandoned();
        const cur = await deviceSecretStore
          .read(U.NOSTR_NSEC_STORAGE_KEY)
          .catch(() => next.nsec);
        if (cur !== next.nsec) Links.keepCachedLinkAtNextStart(kv);
        return;
      }
      if (curNsec && curNsec !== next.nsec)
        await msgs?.appendIdentityChangeNotices({
          changedAtSec,
          identitySource: idSource,
        });
      Links.forgetInboundLinks();
      lifecycle.reload();
    } finally {
      setPending(null);
    }
  };
  const startSwitch = async (nsec: string, target: Target, choose: boolean) => {
    const next = idOf(nsec);
    const sk = next ? Linkstr.decodeNsec(next.nsec) : null;
    if (!next || !sk) return toast(t("nostrPasteInvalid"));
    if (next.nsec === curNsec) return;
    const pubkey = Linkstr.derivePubkey(sk);
    const linkyProfile =
      myProf ??
      (curNpub ? LCon.loadCachedProfile(kv, curNpub)?.metadata : null) ??
      new Linkstr.ProfileMetadata({});
    const cancelled = new Promise<null>((r) => {
      cancelRef.current = () => r(null);
    });
    setPending({ phase: "checking", npub: next.npub, pubkey, target });
    const got = await Promise.race([
      LCon.checkIdentityForSwitch({
        fetchProfile,
        lookupOwnedAddress: () =>
          U.fetchOwnedLightningAddress(cfg.npubCash.serverUrl, sk),
        npub: next.npub,
        pubkey,
        target,
      }),
      cancelled,
    ]);
    cancelRef.current = null;
    if (!got) return;
    const { check, lightningAddress } = got;
    if (check.kind === "none" || (check.kind === "found" && !choose)) {
      setPending({ phase: "switching", npub: next.npub, pubkey, target });
      const ch = check.kind === "found" ? "nostr" : "linky";
      return applySwitch(
        next,
        target,
        check,
        lightningAddress,
        linkyProfile,
        ch,
      );
    }
    setPending({
      phase: "choosing",
      check,
      lightningAddress,
      linkyProfile,
      npub: next.npub,
      nsec: next.nsec,
      pubkey,
      target,
    });
  };
  const runBusy = (work: () => Promise<void>) =>
    busy
      ? Promise.resolve()
      : (setBusy(true), work().finally(() => setBusy(false)));
  const onAns = async (choice: Choice | null) => {
    if (pending?.phase === "checking" && choice === null) {
      cancelRef.current?.();
      setPending(null);
      return log(
        "identitySwitch.profileChosen",
        "User cancelled the identity switch during its check",
        { check: "checking", choice: "cancel", target: pending.target },
        pending.pubkey,
      );
    }
    if (pending?.phase !== "choosing" || busy) return;
    const { check, lightningAddress, linkyProfile, nsec, pubkey, target } =
      pending;
    log(
      "identitySwitch.profileChosen",
      choice === null
        ? "User cancelled the identity switch"
        : `User switched identity using the ${choice} profile`,
      { check: check.kind, choice: choice ?? "cancel", target },
      pubkey,
    );
    const next = idOf(nsec);
    if (choice === null || !next) return setPending(null);
    await runBusy(() =>
      applySwitch(next, target, check, lightningAddress, linkyProfile, choice),
    );
  };
  const isCustom = src === "custom";
  const npub = curNpub ?? "";
  const otherPv = usePreview((isCustom ? derived : attached)?.npub ?? null);
  const copyNsec = async () => {
    if (!curNsec) return;
    const ok = await Clipboard.setStringAsync(curNsec).catch(() => false);
    toast(t(ok ? "nostrKeysCopied" : "copyFailed"));
  };
  const pasteCustom = () =>
    void runBusy(async () => {
      if (!seed) return toast(t("seedMissing"));
      const txt = (await readClipboardText()).trim();
      if (!txt) return toast(t("pasteEmpty"));
      await startSwitch(txt, "custom", true);
    });
  const remAtt = async () => {
    if (!attached || attached.nsec === curNsec) return;
    await deviceSecretStore.remove(U.NOSTR_ATTACHED_NSEC_STORAGE_KEY);
    setAttached(null);
    log(
      "identitySwitch.attachedRemoved",
      "User removed the attached custom identity from this device",
      { npub: attached.npub },
    );
  };
  const swTo = (id: Id | null, target: Target) => () =>
    void runBusy(async () => {
      if (id) await startSwitch(id.nsec, target, false);
    });
  const curPv: Prev = {
    ln: prof.effectiveMyLightningAddress ?? "",
    name: prof.effectiveProfileName || U.formatShortNpub(npub),
    npub,
    pic: prof.effectiveProfilePicture,
  };
  const copyAct = smBtn(
    t("copyNsec"),
    () => nsecArm.confirm(() => void copyNsec()),
    "KeyRound",
    nsecArm.armed ? "danger" : "ghost",
    "copy-nostr-keys",
    !curNsec,
  );
  const derAct = smBtn(
    t("switchToDefaultIdentity"),
    () => derArm.confirm(swTo(derived, "default")),
    "Repeat",
    derArm.armed ? "danger" : "secondary",
    "switch-to-derived-identity",
    busy || !derived || derived.nsec === curNsec,
  );
  const attAct = row(
    { gap: "$sm", flexWrap: "wrap" },
    smBtn(
      t("nostrIdentitySwitchTo"),
      swTo(attached, "custom"),
      "Repeat",
      "secondary",
      "switch-to-attached-identity",
      busy,
    ),
    smBtn(
      t("nostrIdentityRemove"),
      () => remArm.confirm(() => void remAtt()),
      "Trash2",
      remArm.armed ? "danger" : "ghost",
      "remove-attached-identity",
    ),
  );
  const curTitle = t(
    isCustom ? "nostrIdentityCustomTitle" : "nostrIdentityDerivedTitle",
  );
  const othTitle = t(
    isCustom ? "nostrIdentityDerivedTitle" : "nostrIdentityCustomTitle",
  );
  const pasteBox = h(
    React.Fragment,
    null,
    txt(t("nostrIdentityCustomHint"), {
      variant: "caption",
      color: "$colorMuted",
    }),
    btn(t("pasteCustomNostrKeys"), pasteCustom, {
      variant: "secondary",
      icon: "ClipboardPaste",
      testID: "paste-nostr-keys",
      disabled: busy || !curNsec || !seed,
    }),
  );
  return scr(
    "settingsNostrIdentity",
    txt(
      t(isCustom ? "nostrIdentityUsingCustom" : "nostrIdentityUsingDerived"),
      {
        color: "$colorSubtle",
      },
    ),
    card(
      { backgroundColor: "$accentSoft", testID: "nostr-identity-current" },
      row(
        { gap: "$sm", alignItems: "center" },
        txt(curTitle, { variant: "label", color: "$colorMuted", flex: 1 }),
        h(UI.Pill, {
          size: "sm",
          tone: "accent",
          label: t("nostrIdentityInUse"),
        }),
      ),
      h(IdHead, { pv: curPv, actions: copyAct }),
    ),
    card(
      { testID: "nostr-identity-other" },
      txt(othTitle, { variant: "label", color: "$colorMuted" }),
      otherPv
        ? h(IdHead, { pv: otherPv, actions: isCustom ? derAct : attAct })
        : pasteBox,
    ),
    pending && h(ChoiceSheet, { pending, onAns }),
  );
}
