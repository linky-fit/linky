import * as Linkstr from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getContactPublicProfile } from "@linky-fit/linky-core/lib/contactProfile";
import { deriveDefaultProfile } from "@linky-fit/linky-core/lib/derivedProfile";
import * as KS from "@linky-fit/linky-core/lib/keySwitchProfile";
import * as PC from "@linky-fit/linky-core/lib/profileCache";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { SecretsNotSaved } from "@linky-fit/linky-core/platform/identitySecrets";
import { useMessagesCommands } from "@linky-fit/linky-core/react/messages/useMessagesCommands";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { fetchAndCacheProfile } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import { useIdentityRepository } from "@linky-fit/linky-core/react/useLinksync";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import * as Relays from "@linky-fit/linky-core/state/messages/relays";
import * as IdState from "@linky-fit/linky-core/state/session/identity";
import * as Session from "@linky-fit/linky-core/state/session/session";
import * as K from "@linky-fit/linky-core/utils/constants";
import * as Fmt from "@linky-fit/linky-core/utils/formatting";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { fetchOwnedLightningAddress } from "@linky-fit/linky-core/utils/npubCashOwnedAddress";
import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils/slip39Nostr";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { Effect, Exit } from "effect";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as Beacon from "../../beacon/identityChange";
import { readClipboardText, useCopyText } from "../../contacts/clipboard";
import { identitySwitchPause } from "../../e2e/identitySwitchPause";
import * as Links from "../../links/forgetInboundLinks";
import { deviceSecretStore } from "../../platform/secretStore";
import * as S from "../shared";
import {
  switchStoredIdentity,
  type SyncedIdentityWrite,
} from "./storedIdentitySwitch";

const {
  Avatar,
  Button,
  Card,
  Icon,
  Pill,
  Row,
  SegmentedControl,
  Sheet,
  Spinner,
  Stack,
  Text,
} = S.UI;
const { useAtom, useAtomValue, useLinkstrCommands } = S.LReact;
type Id = { readonly nsec: string; readonly npub: string };
type Prev = {
  readonly ln: string;
  readonly name: string;
  readonly npub: string;
  readonly pic: string | null;
};
type Choice = IdState.IdentityProfileSource;
type Target = IdState.IdentitySwitchTarget;
type SwitchCheck = Awaited<
  ReturnType<typeof KS.checkIdentityForSwitch>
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
  ln: getContactPublicProfile(npub, m).lnAddress,
  name: Fmt.getBestNostrName(m),
  pic: PC.getProfilePictureUrl(m),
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

function ChoiceSheet(p: {
  pending: IdState.PendingIdentitySwitch;
  onAns: (s: Choice | null) => Promise<void>;
}) {
  const { t } = S.useTranslation();
  const [okBusy, setOkBusy] = useState(false);
  const [src, setSrc] = useState<Choice>("linky");
  const busy = okBusy || p.pending.phase === "switching";
  const np =
    p.pending.phase === "choosing" && p.pending.check.kind === "found"
      ? p.pending.check.metadata
      : null;
  const pv =
    p.pending.phase === "choosing"
      ? KS.profileForIdentitySwitch({
          lightningAddress: p.pending.lightningAddress,
          linkyProfile: p.pending.linkyProfile,
          nostrProfile: np,
          source: src,
        })
      : null;
  const sn = Fmt.formatShortNpub(p.pending.npub);
  const name = (pv && Fmt.getBestNostrName(pv)) ?? sn;
  const confirm = () => {
    setOkBusy(true);
    void p.onAns(src).finally(() => setOkBusy(false));
  };
  const cancel = () => void p.onAns(null);
  const line = (
    icon: S.UI.IconName,
    v: string | undefined,
    muted?: boolean,
  ) => (
    <Row alignItems="center" gap="$sm">
      <Icon name={icon} size="sm" color="$colorMuted" />
      <Text
        variant="caption"
        flex={1}
        numberOfLines={1}
        color={muted ? "$colorMuted" : "$color"}
      >
        {v}
      </Text>
    </Row>
  );
  const opts: { value: Choice; label: string }[] = [
    { value: "linky", label: t("identityProfileUseLinky") },
    { value: "nostr", label: t("identityProfileUseNostr") },
  ];
  const title = t("identityProfileChoiceTitle");
  const pic = pv ? (PC.getProfilePictureUrl(pv) ?? undefined) : undefined;
  const waitKey =
    p.pending.phase === "checking"
      ? "identityProfileChecking"
      : "identityProfileSwitching";
  const body = pv ? (
    <>
      <Text variant="body" color="$colorSubtle">
        {t(
          np ? "identityProfileChoiceFound" : "identityProfileChoiceUnchecked",
        )}
      </Text>
      {np ? (
        <SegmentedControl
          accessibilityLabel={title}
          value={src}
          onValueChange={setSrc}
          options={opts}
        />
      ) : null}
      <Card
        backgroundColor="$surfaceRaised"
        gap="$md"
        padding="$md"
        testID="identity-profile-preview"
      >
        <Row>
          <Avatar name={name} size="lg" uri={pic} />
          <Stack flex={1} minWidth={0} gap="$xs">
            <Text variant="heading" numberOfLines={1}>
              {name}
            </Text>
            <Text variant="caption" mono color="$colorMuted" numberOfLines={1}>
              {sn}
            </Text>
          </Stack>
        </Row>
        {pv.about ? <Text variant="body">{pv.about}</Text> : null}
        {line("Zap", pv.lud16)}
        {line(
          "ShieldCheck",
          pv.nip05 ?? t("identityProfileNoHandle"),
          !pv.nip05,
        )}
      </Card>
      {np ? (
        <Text variant="caption" color="$colorMuted">
          {t("identityProfileAddressNote")}
        </Text>
      ) : null}
      <Button
        loading={okBusy}
        testID="identity-profile-confirm"
        onPress={confirm}
      >
        {t("identityProfileConfirm")}
      </Button>
    </>
  ) : (
    <Row alignItems="center" gap="$sm" paddingVertical="$lg">
      <Spinner />
      <Text variant="body" color="$colorSubtle" flex={1}>
        {t(waitKey)}
      </Text>
    </Row>
  );
  return (
    <Sheet open onOpenChange={(o) => !o && !busy && cancel()} title={title}>
      <Stack gap="$lg" testID="identity-profile-choice">
        {body}
        <Button variant="secondary" disabled={busy} onPress={cancel}>
          {t("identityProfileCancel")}
        </Button>
      </Stack>
    </Sheet>
  );
}

function IdHead({ pv, actions }: { pv: Prev; actions?: ReactNode }) {
  const copy = useCopyText();
  const { t } = S.useTranslation();
  const cp = (lbl: string, val: string, shown: string) => (
    <Button
      variant="ghost"
      size="sm"
      icon="Copy"
      maxWidth="100%"
      accessibilityLabel={lbl}
      onPress={() => void copy(val)}
    >
      {shown}
    </Button>
  );
  return (
    <Row gap="$md" alignItems="flex-start">
      <Avatar name={pv.name} uri={pv.pic ?? undefined} />
      <Stack flex={1} minWidth={0} gap="$xs" alignItems="flex-start">
        <Text variant="heading" numberOfLines={1}>
          {pv.name}
        </Text>
        {pv.ln
          ? cp(
              t("lightningAddress"),
              pv.ln,
              Fmt.formatShortLightningAddress(pv.ln),
            )
          : null}
        {cp(`${t("copy")} ${t("npub")}`, pv.npub, Fmt.formatShortNpub(pv.npub))}
        {actions}
      </Stack>
    </Row>
  );
}

const usePreview = (npub: string | null): Prev | null => {
  const { lang } = S.useTranslation();
  const { kv } = useAtomValue(S.platformAtom);
  const { fetchProfile } = useLinkstrCommands();
  const [got, setGot] = useState<ReturnType<typeof prevOf> | null>(null);
  useEffect(() => {
    if (!npub) return;
    let dead = false;
    void fetchAndCacheProfile(kv, fetchProfile, npub).then(
      (m) => !dead && m && setGot(prevOf(npub, m)),
    );
    return () => void (dead = true);
  }, [fetchProfile, kv, npub]);
  return useMemo(() => {
    if (!npub) return null;
    const def = deriveDefaultProfile(npub, lang);
    const cached = PC.loadCachedProfile(kv, npub)?.metadata;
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
  const { t } = S.useTranslation();
  const toast = S.usePushToast();
  const { kv, config: cfg, lifecycle } = useAtomValue(S.platformAtom);
  const sec = Session.sessionSecrets(useAtomValue(Session.sessionAtom));
  const curNsec = (sec?.nsec ?? "").trim();
  const seed = (sec?.slip39Seed ?? "").trim();
  const curNpub = useAtomValue(Session.currentNpubAtom);
  const src = useAtomValue(IdState.nostrIdentitySourceAtom);
  const [pending, setPending] = useAtom(IdState.pendingIdentitySwitchAtom);
  const myProf = useAtomValue(myProfileMetadataAtom);
  const relayUrls = useAtomValue(Relays.nostrRelayUrlsAtom);
  const rec = useAtomValue(Relays.recommendedRelaysAtom);
  const { fetchProfile } = useLinkstrCommands();
  const idRepo = useIdentityRepository();
  const msgs = useMessagesCommands();
  const prof = useEffectiveProfile();
  const [derived, setDerived] = useState<Id | null>(null);
  const [attached, setAttached] = useState<Id | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  const nsecArm = useArmedAction(() => toast(t("sensitiveActionArmedHint")));
  const derArm = useArmedAction(() => toast(t("defaultIdentityArmedHint")));
  const remArm = useArmedAction(() => toast(t("deleteArmedHint")));

  useEffect(() => {
    let dead = false;
    void deriveNostrKeysFromSlip39(seed).then(
      (k) => !dead && setDerived(k ? idOf(k.nsec) : null),
    );
    void deviceSecretStore
      .read(K.NOSTR_ATTACHED_NSEC_STORAGE_KEY)
      .then((n) => !dead && setAttached(idOf(n)));
    return () => void (dead = true);
  }, [seed]);

  const publishNew = async (next: Id, meta: Linkstr.ProfileMetadata) => {
    const sk = Linkstr.decodeNsec(next.nsec);
    const nr = makeNostrRelays(cfg.nostrRelays);
    const relays = nr
      .withRecommendedNostrRelays(relayUrls, rec)
      .filter(nr.isRelayUrl);
    const allow = cfg.nostrRelays.allowInsecureLocalhostRelays;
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
          allowInsecureLocalhost: allow,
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
    if (ok) PC.saveCachedProfile(kv, next.npub, meta, nowSeconds());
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
    const meta = KS.profileForIdentitySwitch({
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
          `${t("errorPrefix")}: ${getUnknownErrorMessage(error, "unknown")}`,
        );
        return false;
      });
      if (!stored) {
        if (beaconBegan) Beacon.identityChangeAbandoned();
        const cur = await deviceSecretStore
          .read(K.NOSTR_NSEC_STORAGE_KEY)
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
      (curNpub ? PC.loadCachedProfile(kv, curNpub)?.metadata : null) ??
      new Linkstr.ProfileMetadata({});
    const cancelled = new Promise<null>((r) => {
      cancelRef.current = () => r(null);
    });
    setPending({ phase: "checking", npub: next.npub, pubkey, target });
    const lookupOwnedAddress = () =>
      fetchOwnedLightningAddress(cfg.npubCash.serverUrl, sk);
    const got = await Promise.race([
      KS.checkIdentityForSwitch({
        fetchProfile,
        lookupOwnedAddress,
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
      return applySwitch(
        next,
        target,
        check,
        lightningAddress,
        linkyProfile,
        check.kind === "found" ? "nostr" : "linky",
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
    if (curNsec)
      toast(
        t(
          (await Clipboard.setStringAsync(curNsec).catch(() => false))
            ? "nostrKeysCopied"
            : "copyFailed",
        ),
      );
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
    await deviceSecretStore.remove(K.NOSTR_ATTACHED_NSEC_STORAGE_KEY);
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
  const sm = (
    label: string,
    onPress: () => void,
    testID: string,
    icon: S.UI.IconName,
    variant: "secondary" | "danger" | "ghost",
    disabled?: boolean,
  ) => (
    <Button
      size="sm"
      variant={variant}
      icon={icon}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
    >
      {label}
    </Button>
  );
  const curPv: Prev = {
    ln: prof.effectiveMyLightningAddress ?? "",
    name: prof.effectiveProfileName || Fmt.formatShortNpub(npub),
    npub,
    pic: prof.effectiveProfilePicture,
  };
  const copyAct = sm(
    t("copyNsec"),
    () => nsecArm.confirm(() => void copyNsec()),
    "copy-nostr-keys",
    "KeyRound",
    nsecArm.armed ? "danger" : "ghost",
    !curNsec,
  );
  const derAct = sm(
    t("switchToDefaultIdentity"),
    () => derArm.confirm(swTo(derived, "default")),
    "switch-to-derived-identity",
    "Repeat",
    derArm.armed ? "danger" : "secondary",
    busy || !derived || derived.nsec === curNsec,
  );
  const attAct = (
    <Row gap="$sm" flexWrap="wrap">
      {sm(
        t("nostrIdentitySwitchTo"),
        swTo(attached, "custom"),
        "switch-to-attached-identity",
        "Repeat",
        "secondary",
        busy,
      )}
      {sm(
        t("nostrIdentityRemove"),
        () => remArm.confirm(() => void remAtt()),
        "remove-attached-identity",
        "Trash2",
        remArm.armed ? "danger" : "ghost",
      )}
    </Row>
  );
  const pasteBtn = (
    <Button
      variant="secondary"
      icon="ClipboardPaste"
      testID="paste-nostr-keys"
      disabled={busy || !curNsec || !seed}
      onPress={pasteCustom}
    >
      {t("pasteCustomNostrKeys")}
    </Button>
  );
  const curTitle = t(
    isCustom ? "nostrIdentityCustomTitle" : "nostrIdentityDerivedTitle",
  );
  const othTitle = t(
    isCustom ? "nostrIdentityDerivedTitle" : "nostrIdentityCustomTitle",
  );

  return (
    <S.AppScreen route={{ kind: "settingsNostrIdentity" }}>
      <Stack gap="$lg">
        <Text color="$colorSubtle">
          {t(
            isCustom ? "nostrIdentityUsingCustom" : "nostrIdentityUsingDerived",
          )}
        </Text>
        <Card
          gap="$md"
          padding="$md"
          backgroundColor="$accentSoft"
          testID="nostr-identity-current"
        >
          <Row gap="$sm" alignItems="center">
            <Text variant="label" color="$colorMuted" flex={1}>
              {curTitle}
            </Text>
            <Pill size="sm" tone="accent" label={t("nostrIdentityInUse")} />
          </Row>
          <IdHead pv={curPv} actions={copyAct} />
        </Card>
        <Card gap="$md" padding="$md" testID="nostr-identity-other">
          <Text variant="label" color="$colorMuted">
            {othTitle}
          </Text>
          {isCustom && otherPv ? (
            <IdHead pv={otherPv} actions={derAct} />
          ) : otherPv ? (
            <IdHead pv={otherPv} actions={attAct} />
          ) : (
            <>
              <Text variant="caption" color="$colorMuted">
                {t("nostrIdentityCustomHint")}
              </Text>
              {pasteBtn}
            </>
          )}
        </Card>
        {pending ? <ChoiceSheet pending={pending} onAns={onAns} /> : null}
      </Stack>
    </S.AppScreen>
  );
}
