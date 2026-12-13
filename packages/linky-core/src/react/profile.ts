import { getPayableLightningInvoice } from "@linky-fit/linkshu";
import { ProfileMetadata, StatusDraft } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import type { SettingsRepository } from "@linky-fit/linksync";
import { advertisedProxyPaymentCurrencies as advertised } from "@linky-fit/proxy-payment";
import { Exit, Struct } from "effect";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { I18nKey } from "../i18n/index";
import * as ns from "../lib/contacts";
import { runWrite } from "../lib/misc";
import type { LifecyclePort } from "../platform";
import * as oc from "../state/contacts";
import { linkshuCommandsAtom } from "../state/linkshu";
import * as ss from "../state/session";
import * as SW from "../state/wallet";
import * as uc from "../utils";
import type { ContactsNavigate } from "./contacts";
import * as Misc from "./misc";
import { useWalletBalance, useWalletInventory } from "./wallet";

const { useAtomValue: useV, useAtomSet: useSet } = LR;
const lo = (s?: string | null) => (s ?? "").trim().toLowerCase();
export const ownProxyPaymentCurrencies = (
  setting: readonly string[] | null,
  status: string | null,
) =>
  advertised(
    setting === null ? null : { proxyPaymentCurrencies: setting },
    status,
  );
const useOwnCur = () => {
  const [setting, status] = [
    Misc.useSetting("proxyPaymentCurrencies"),
    useV(oc.myProfileAtom, (m) => m.status),
  ];
  return useMemo(
    () => ownProxyPaymentCurrencies(setting, status),
    [setting, status],
  );
};
export const useUpdateMyProfile = () => Misc.useAtomPatch(oc.myProfileAtom);
export interface ProfileEditorPlatform {
  readonly preparePicture: (picture: string, nsec: string) => Promise<string>;
  readonly avatarCache: ns.AvatarCache | null;
  readonly navigate: ContactsNavigate;
}
const OMIT = [
  "name",
  "displayName",
  "lud16",
  "lud06",
  "nip05",
  "picture",
] as const;
const FIELDS = ["name", "lnAddress", "picture", "status"] as const;
export const useProfileEditor = ({
  avatarCache,
  navigate,
  preparePicture,
}: ProfileEditorPlatform) => {
  const { kv } = useV(ss.platformAtom);
  const { reg, setStatus, t } = Misc.useUi();
  const d = useV(oc.profileDraftAtom);
  const upd = Misc.useAtomPatch(oc.profileDraftAtom);
  const updMy = useUpdateMyProfile();
  const setMeta = useSet(oc.myProfileMetadataAtom);
  const [npub, nsec] = [useV(ss.currentNpubAtom), useV(ss.currentNsecAtom)];
  const myMeta = useV(oc.myProfileMetadataAtom);
  const myStatus = useV(oc.myProfileAtom, (m) => m.status);
  const ownCur = useOwnCur();
  const eff = useV(oc.effectiveProfileAtom);
  const owned = useV(oc.ownedLightningAddressesAtom);
  const { publishProfile, publishStatus } = LR.useLinkstrCommands();
  const dirty = Boolean(
    d.editing &&
    d.initial &&
    FIELDS.some((k) => d[k].trim() !== d.initial![k].trim()),
  );
  const cand = uc.getOwnLightningAddressInputCandidate(d.lnAddress);
  const addr = cand?.lightningAddress;
  const known =
    addr &&
    (addr === lo(eff.effectiveMyLightningAddress) ||
      addr === lo(eff.defaultLightningAddress) ||
      owned.addresses.some((a) => lo(a) === addr));
  const unconf = addr && !known ? cand : null;
  const errMsg = (e: unknown) =>
    setStatus(`${t("errorPrefix")}: ${String(e ?? "unknown")}`);
  const save = async () => {
    if (unconf || reg.get(oc.profileDraftAtom).saving) return;
    upd({ saving: true });
    try {
      if (!npub || !nsec) return setStatus(t("profileMissingNpub"));
      const [name, ln, status] = [
        d.name.trim(),
        (cand?.lightningAddress ?? d.lnAddress).trim(),
        d.status.trim(),
      ];
      const picture = await preparePicture(d.picture, nsec);
      const nextSt = ns.buildProfileGeneralStatus({
        currencies: ownCur,
        text: d.status,
      });
      const prev = myMeta ?? ns.loadCachedProfile(kv, npub)?.metadata ?? null;
      const nip05 = uc.getProfileNip05(ln, prev?.nip05);
      const nextMeta = new ProfileMetadata({
        ...(prev ? Struct.omit(prev, OMIT) : {}),
        ...(name && { name, displayName: name }),
        ...(ln && { lud16: ln, ...(prev?.lud06 && { lud06: prev.lud06 }) }),
        ...(nip05 && { nip05 }),
        ...(picture && { picture }),
      });
      if (
        Exit.isFailure(
          await publishStatus(new StatusDraft({ content: nextSt ?? "" })),
        )
      )
        throw new Error("status publish failed");
      if (Exit.isFailure(await publishProfile(nextMeta)))
        throw new Error("publish failed");
      const now = uc.nowSeconds();
      ns.saveCachedProfile(kv, npub, nextMeta, now);
      ns.saveCachedStatus(kv, npub, nextSt ?? "", now);
      setMeta(nextMeta);
      updMy({
        name: name || null,
        lnAddress: ln || null,
        picture: picture || null,
        status: nextSt,
      });
      void (!picture || !uc.isHttpUrl(picture)
        ? avatarCache?.delete(npub)
        : avatarCache?.cache(npub, picture));
      upd({
        lnAddress: ln,
        name,
        picture,
        status,
        editing: false,
        initial: null,
      });
      navigate({ kind: "profile" });
    } catch (e) {
      errMsg(e);
    } finally {
      upd({ saving: false });
    }
  };
  const toggle = () => {
    if (d.editing) return upd({ editing: false, initial: null });
    const name =
      (myMeta ? uc.getBestNostrName(myMeta) : null) ??
      eff.effectiveProfileName ??
      "";
    const pic = ss.trim(myMeta?.picture ?? eff.effectiveProfilePicture);
    const gen = ns.buildLoreleiAvatarUrl(npub ?? name);
    const custom = pic && pic !== gen ? pic : "";
    const status = ns.parseProfileGeneralStatus(myStatus).text ?? "";
    const initial = {
      name,
      lnAddress: eff.effectiveMyLightningAddress ?? "",
      picture: pic || gen,
      status,
    };
    upd({
      ...initial,
      customPictureUrl: custom,
      editing: true,
      initial,
      pictureKind: custom ? ("custom" as const) : ("generated" as const),
    });
  };
  const fnRef = Misc.useLatest({ save, toggle, errMsg });
  const stable = useMemo(
    () => ({
      onProfilePhotoError: (e: unknown) => fnRef.current.errMsg(e),
      onProfilePhotoSelected: (u: string) =>
        upd({ customPictureUrl: u, pictureKind: "custom", picture: u }),
      setIsProfileEditing: (editing: boolean) => upd({ editing }),
      toggleProfileEditing: () => fnRef.current.toggle(),
    }),
    [fnRef, upd],
  );
  return {
    ...stable,
    isProfileEditing: d.editing,
    profileCustomPictureUrl: d.customPictureUrl,
    profileEditLnAddress: d.lnAddress,
    profileEditName: d.name,
    profileEditPicture: d.picture,
    profileEditStatus: d.status,
    profileEditsSavable:
      dirty && Boolean(npub && nsec) && !(owned.loading && unconf),
    profileIsSaving: d.saving,
    profileSelectedPictureKind: d.pictureKind,
    saveProfileEdits: save,
    setProfileEditLnAddress: (lnAddress: string) => upd({ lnAddress }),
    setProfileEditName: (name: string) => upd({ name }),
    setProfileEditStatus: (status: string) => upd({ status }),
    shuffleProfileAvatar: () =>
      upd({
        pictureKind: "generated",
        picture: ns.buildLoreleiAvatarUrl(crypto.randomUUID()),
      }),
    unregisteredOwnLightningAddress: owned.loading ? null : unconf,
  };
};
type Claim = oc.PendingOwnAddressClaim;
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const giveUpAt = (c: Claim) =>
  c.phase !== "claiming"
    ? null
    : c.refusal !== undefined
      ? 0
      : (getPayableLightningInvoice(c.invoice)?.expiresAtSec ?? 0);
const CLAIM_LOCK = { key: "linky.ownLightningAddressPurchase", ttlMs: 120_000 };
const holdWork = async <A>(lc: LifecyclePort, task: () => Promise<A>) => {
  if (!lc.acquireWalletWorkGuard) {
    const w = task();
    lc.deferUpdateWhile(
      w.then(
        () => {},
        () => {},
      ),
    );
    return w;
  }
  const rel = await lc.acquireWalletWorkGuard();
  return task().finally(rel);
};
export const useOwnAddressClaimStore = () => {
  const { kv } = useV(ss.platformAtom);
  const npub = useV(ss.currentNpubAtom) ?? "";
  const reg = Misc.useRegistry();
  const claim = useV(oc.pendingOwnAddressClaimAtom(npub));
  const remember = (next: Claim | null) => {
    if (!npub) return false;
    const ok = oc.writePendingOwnAddressClaim(kv, npub, next);
    if (ok) reg.set(oc.pendingOwnAddressClaimAtom(npub), next);
    return ok;
  };
  return {
    claim: npub ? claim : null,
    readStored: () => (npub ? oc.readPendingOwnAddressClaim(kv, npub) : null),
    remember,
  };
};
const useMelts = () => {
  const c = Misc.useAsyncAtom(linkshuCommandsAtom);
  return (inv: string) =>
    c
      ? c.readCashuMeltOperations(inv).catch(() => null)
      : Promise.resolve(null);
};
export const claimRefusalText = (
  t: ReturnType<typeof Misc.useTranslation>["t"],
  reason: string,
) =>
  reason === "This username is already taken"
    ? t("claimOwnLightningAddressTaken")
    : reason === "Username already set"
      ? t("claimOwnLightningAddressAlreadySet")
      : reason;
export const useOwnLightningAddressClaimDriver = (enabled: boolean) => {
  const { t, toast } = Misc.useUi();
  const { config, kv, lifecycle } = useV(ss.platformAtom);
  const [npub, nsec, pubkey] = [
    useV(ss.currentNpubAtom),
    useV(ss.currentNsecAtom),
    useV(ss.currentPubkeyAtom),
  ];
  const { claim, readStored, remember } = useOwnAddressClaimStore();
  const melts = useMelts();
  const setMeta = useSet(oc.myProfileMetadataAtom);
  const updateMy = useUpdateMyProfile();
  const { fetchProfile, publishProfile } = LR.useLinkstrCommands();
  const setClaimed = useSet(oc.claimedOwnLightningAddressAtom);
  const nudge = useV(oc.ownAddressClaimNudgeAtom);
  const ensure = async (ln: string) => {
    if (!npub || !pubkey) return false;
    const res = await fetchProfile(pubkey);
    if (Exit.isFailure(res)) return false;
    const [rel, c] = [res.value.profile, ns.loadCachedProfile(kv, npub)];
    const cur =
      rel && (!c || rel.updatedAt > c.updatedAt)
        ? rel.metadata
        : (c?.metadata ?? null);
    const keep = (m: ProfileMetadata) => (
      ns.saveCachedProfile(kv, npub, m, uc.nowSeconds()),
      setMeta(m),
      updateMy({ lnAddress: ln }),
      true
    );
    if (cur && lo(cur.lud16) === ln) return keep(cur);
    const nip05 = uc.getProfileNip05(ln, cur?.nip05);
    const next = new ProfileMetadata({
      ...(cur ? Struct.omit(cur, ["lud16", "nip05"]) : {}),
      lud16: ln,
      ...(nip05 && { nip05 }),
    });
    return Exit.isSuccess(await publishProfile(next)) && keep(next);
  };
  const passFn = async () => {
    const cur = readStored();
    if (!cur) return null;
    const step = await uc.advanceOwnAddressClaim(cur, {
      makeNip98AuthHeader: (u, m, p) =>
        SW.makeNpubCashAuthHeader(nsec, u, m, p),
      serverBaseUrl: config.npubCash.serverUrl,
      walletPaid: async (inv) => uc.isInvoicePaid((await melts(inv)) ?? []),
      ensureProfileNames: ensure,
    });
    if (!eq(readStored(), cur)) return null;
    Misc.logApp(
      "profile.ownAddressClaimResumed",
      `A linky.fit address claim pass: ${step.kind}`,
      {
        outcome: step.kind,
        username: cur.username,
      },
    );
    if (step.kind === "keep") {
      if (!eq(step.claim, cur)) remember(step.claim);
    } else {
      remember(null);
      if (step.kind === "done") setClaimed(cur.lightningAddress);
      toast(
        step.kind === "done"
          ? t("claimOwnLightningAddressCongratsTitle")
          : t("claimOwnLightningAddressFailedAfterPayment")
              .replace("{address}", cur.lightningAddress)
              .replace("{reason}", claimRefusalText(t, step.reason)),
      );
    }
    return step;
  };
  const latestPass = Misc.useLatest(
    async (): Promise<uc.OwnAddressClaimStep | "busy" | null> => {
      const out = await lifecycle.withTabLockIfFree({
        ...CLAIM_LOCK,
        fn: passFn,
      });
      return out === undefined ? "busy" : out;
    },
  );
  useEffect(() => {
    if (!enabled || !claim) return;
    const ac = new AbortController();
    let tmr: ReturnType<typeof setTimeout> | undefined;
    let delay = 2_000;
    const run = async () => {
      const out = await latestPass.current().catch(() => "busy" as const);
      if (ac.signal.aborted || out === null) return;
      if (out === "busy") tmr = setTimeout(() => void run(), 1_000);
      else if (out.kind === "keep") {
        tmr = setTimeout(() => void run(), delay);
        delay = Math.min(delay * 2, 300_000);
      }
    };
    void run();
    return () => (ac.abort(), clearTimeout(tmr));
  }, [claim, enabled, latestPass, nudge]);
};
export const useOwnAddressClaimGiveUp = () => {
  const { claim, readStored, remember } = useOwnAddressClaimStore();
  const [melts, inv] = [useMelts(), useWalletInventory()];
  const at = claim ? giveUpAt(claim) : null;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const ms = at === null ? 0 : (at - uc.nowSeconds()) * 1000;
    if (ms <= 0) return;
    const t = setTimeout(bump, ms);
    return () => clearTimeout(t);
  }, [at]);
  const unpaid =
    claim?.phase === "claiming" &&
    inv.loaded &&
    uc.isInvoiceCertainlyUnpaid(
      inv.operations.filter(
        (o) => o.kind === "melt" && lo(o.invoice) === lo(claim.invoice),
      ),
    );
  const giveUp = async (confirmed: Claim) => {
    const s = readStored();
    if (!eq(s, confirmed) || s?.phase !== "claiming") return;
    const open = giveUpAt(s);
    if (open === null || open > uc.nowSeconds()) return;
    if (s.refusal === undefined) {
      const ms = await melts(s.invoice);
      if (
        !ms ||
        !uc.isInvoiceCertainlyUnpaid(ms) ||
        !eq(readStored(), confirmed)
      )
        return;
    }
    Misc.logApp(
      "profile.ownAddressClaimGivenUp",
      "User gave up a linky.fit address claim",
      {
        username: s.username,
        refusal: s.refusal ?? null,
      },
    );
    remember(null);
  };
  const ok =
    at !== null && at <= uc.nowSeconds() && claim?.phase === "claiming";
  return { available: ok && (claim.refusal !== undefined || unpaid), giveUp };
};
export const useEffectiveProfile = () => useV(oc.effectiveProfileAtom);
const MSG = {
  checkFailed: "claimOwnLightningAddressCheckFailed",
  alreadySet: "claimOwnLightningAddressAlreadySet",
  already_set: "claimOwnLightningAddressAlreadySet",
  taken: "claimOwnLightningAddressTaken",
  invoice: "claimOwnLightningAddressInvoiceInvalid",
  balance: "payInsufficient",
  storage: "payFailed",
} as const satisfies Record<string, I18nKey>;
const SUFFIX = `@${uc.OWN_LIGHTNING_ADDRESS_DOMAIN}`;
type St = {
  error: string | null;
  checking: boolean;
  confirming: boolean;
  preview: uc.OwnLightningClaimAvailableResult | null;
  ownAddressMode: boolean;
};
export const useOwnLightningAddressPurchase = (p: {
  readonly isProfileEditing: boolean;
  readonly profileEditLnAddress: string;
  readonly setProfileEditLnAddress: (value: string) => void;
  readonly unregisteredOwnLightningAddress: uc.OwnLightningAddressInputCandidate | null;
}) => {
  const { t } = Misc.useTranslation();
  const { formatDisplayedAmountParts: fmt } = Misc.useDisplayAmounts();
  const { config: cfg, lifecycle: lc } = useV(ss.platformAtom);
  const [url, nsec, cmdsAtom] = [
    cfg.npubCash.serverUrl,
    useV(ss.currentNsecAtom),
    useV(SW.walletCommandsAtom),
  ];
  const bal = useWalletBalance(cfg.mainMintUrl);
  const avail = Math.max(bal.cashuBalance, bal.cashuBalanceAfterMelt);
  const claimStore = useOwnAddressClaimStore();
  const [st, patch] = useReducer((c: St, u: Partial<St>) => ({ ...c, ...u }), {
    error: null,
    checking: false,
    confirming: false,
    preview: null,
    ownAddressMode: false,
  });
  const seqRef = useRef(0);
  // Set before the first await so a second tap in the same frame finds it.
  const buying = useRef(false);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  const ln = p.profileEditLnAddress;
  const ownAddressUsername = ln.toLowerCase().endsWith(SUFFIX)
    ? ln.slice(0, -SUFFIX.length)
    : ln;
  const cand = uc.getOwnLightningAddressInputCandidate(ln);
  const isOwnAddressDraft = cand !== null && cand.issue !== "invalid_format";
  const unreg = p.unregisteredOwnLightningAddress;
  const canCheck = p.isProfileEditing && unreg !== null && !unreg.issue;
  const username = unreg?.username ?? null;
  useEffect(() => {
    const seq = ++seqRef.current;
    patch({ error: null, preview: null, checking: false });
    if (!canCheck || username === null) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      patch({ checking: true });
      void uc
        .requestOwnLightningAddressClaimPreview({
          makeNip98AuthHeader: (u, m, b) =>
            SW.makeNpubCashAuthHeader(nsec, u, m, b),
          serverBaseUrl: url,
          signal: ctrl.signal,
          username,
        })
        .then((res) => {
          if (seq !== seqRef.current) return;
          if (res.kind === "available") patch({ preview: res });
          else if (res.kind === "error") patch({ error: res.message });
          else if (res.kind !== "invalid") patch({ error: t(MSG[res.kind]) });
        })
        .finally(() => seq === seqRef.current && patch({ checking: false }));
    }, 1_000);
    return () => (ctrl.abort(), clearTimeout(timer));
  }, [canCheck, nsec, t, url, username]);
  const { preview, ...ui } = st;
  const qSat = preview?.invoice.amountSat ?? null;
  const insufficientBalance =
    qSat !== null && Number.isFinite(qSat) && qSat > avail;
  const offered = preview !== null && preview.username === username;
  const offerRef = Misc.useLatest({ preview, username });
  const a = qSat === null ? null : fmt(qSat);
  const purchaseLabel = a
    ? t("claimOwnLightningAddressPurchaseFor").replace(
        "{amount}",
        `${a.approxPrefix}${a.amountText} ${a.unitLabel}`,
      )
    : t("claimOwnLightningAddressPurchase");
  const purchase = async () => {
    if (
      !preview ||
      !offered ||
      claimStore.claim ||
      bal.cashuIsBusy ||
      buying.current
    )
      return;
    if (insufficientBalance) return patch({ error: t("payInsufficient") });
    if (preview.invoice.expiresAtSec <= uc.nowSeconds())
      return patch({ error: t("claimOwnLightningAddressInvoiceInvalid") });
    const cmds = cmdsAtom?.read();
    if (!cmds) return;
    buying.current = true;
    patch({ error: null, confirming: true });
    const runClaim = async () => {
      if (claimStore.readStored() !== null) return null;
      const ok = () =>
        open.current &&
        offerRef.current.preview === preview &&
        offerRef.current.username === preview.username;
      return ok()
        ? uc.purchaseOwnLightningAddressClaim({
            availableBalanceSat: avail,
            isStillOffered: ok,
            makeNip98AuthHeader: (u, m, b) =>
              SW.makeNpubCashAuthHeader(nsec, u, m, b),
            payLightningInvoiceWithCashu: (inv) =>
              cmds.payLightningInvoiceWithCashu(inv),
            preview,
            rememberClaim: claimStore.remember,
            serverBaseUrl: url,
          })
        : null;
    };
    try {
      const res = await lc.withTabLockIfFree({
        ...CLAIM_LOCK,
        fn: () => holdWork(lc, runClaim),
      });
      if (res?.kind === "refused") patch({ error: t(MSG[res.reason]) });
    } catch (e) {
      patch({ error: uc.getUnknownErrorMessage(e, t("payFailed")) });
    } finally {
      buying.current = false;
      patch({ confirming: false });
    }
  };
  const setMode = (ownAddressMode: boolean, v: string) => (
    patch({ ownAddressMode }),
    p.setProfileEditLnAddress(v)
  );
  return {
    ...ui,
    changeLnAddress: (txt: string) => {
      if (txt.includes("@")) patch({ ownAddressMode: false });
      p.setProfileEditLnAddress(txt);
    },
    insufficientBalance,
    isOwnAddressDraft,
    ownAddressSuffix: SUFFIX,
    ownAddressUsername,
    purchase,
    purchaseDisabled: Boolean(
      claimStore.claim ||
      !offered ||
      bal.cashuIsBusy ||
      insufficientBalance ||
      st.checking ||
      !cmdsAtom,
    ),
    purchaseLabel,
    restoreLnAddress: (addr: string) => setMode(false, addr),
    startOwnAddress: () =>
      setMode(true, isOwnAddressDraft ? ownAddressUsername : ""),
  };
};
type MapOf<T> = Readonly<Record<string, T | null>>;
export const useOwnProfileFromWatch = (p: {
  readonly currentNpub: string | null;
  readonly metadataByNpub: MapOf<ProfileMetadata>;
  readonly pictureByNpub: MapOf<string>;
  readonly statusByNpub: MapOf<string>;
}) => {
  const [updateMy, setMeta] = [
    useUpdateMyProfile(),
    useSet(oc.myProfileMetadataAtom),
  ];
  const own = uc.normalizeNpubIdentifier(p.currentNpub ?? "");
  const meta = own ? (p.metadataByNpub[own] ?? null) : null;
  const pic =
    own && own in p.pictureByNpub ? (p.pictureByNpub[own] ?? null) : undefined;
  const status =
    own && own in p.statusByNpub ? (p.statusByNpub[own] ?? null) : undefined;
  useEffect(() => {
    if (!meta) return;
    setMeta(meta);
    const name = uc.getBestNostrName(meta);
    const ln = ss.trim(meta.lud16) || ss.trim(meta.lud06);
    updateMy({ ...(name && { name }), lnAddress: ln || null });
  }, [meta, setMeta, updateMy]);
  useEffect(
    () => void (pic !== undefined && updateMy({ picture: pic })),
    [pic, updateMy],
  );
  useEffect(
    () => void (status !== undefined && updateMy({ status })),
    [status, updateMy],
  );
};
export const useOwnedLightningAddresses = (p: {
  currentNpub: string | null;
  enabled?: boolean;
  currentNsec: string | null;
  serverUrl: string;
  setOwnedProfileLightningAddresses: (addresses: string[]) => void;
  setOwnedProfileLightningAddressesLoading: (loading: boolean) => void;
}) => {
  const {
    currentNpub: npub,
    currentNsec: nsec,
    enabled = true,
    serverUrl: url,
  } = p;
  const [setAddrs, setLoad] = [
    p.setOwnedProfileLightningAddresses,
    p.setOwnedProfileLightningAddressesLoading,
  ];
  useEffect(() => {
    if (!enabled) return;
    setAddrs([]);
    if (!npub || !nsec) return setLoad(false);
    setLoad(true);
    const ac = new AbortController();
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const info = await SW.fetchNpubCashInfo(url, nsec, ac.signal).catch(
        () => null,
      );
      if (ac.signal.aborted) return;
      if (!info) {
        t = setTimeout(() => void load(), 15_000);
        return;
      }
      setAddrs(uc.parseNpubCashProfileInfo(info).ownedLightningAddresses);
      setLoad(false);
    };
    void load();
    return () => (ac.abort(), clearTimeout(t));
  }, [enabled, npub, nsec, setAddrs, setLoad, url]);
};
export const useProfileStatusEditor = () => {
  const { setStatus, t } = Misc.useUi();
  const { kv } = useV(ss.platformAtom);
  const [npub, nsec] = [useV(ss.currentNpubAtom), useV(ss.currentNsecAtom)];
  const myStatus = useV(oc.myProfileAtom, (m) => m.status);
  const updMy = useUpdateMyProfile();
  const [saving, setSaving] = LR.useAtom(oc.profileStatusSavingAtom);
  const { publishStatus } = LR.useLinkstrCommands();
  const repo = Misc.useSettingsRepository();
  const setting = Misc.useSetting("proxyPaymentCurrencies");
  const selected = useOwnCur();
  const toggleProfileStatusCurrency = async (c: ns.ProfileStatusCurrency) => {
    if (saving) return;
    if (!npub || !nsec) return setStatus(t("profileMissingNpub"));
    const next = selected.includes(c)
      ? selected.filter((v) => v !== c)
      : [...selected, c];
    const nextSt = ns.buildProfileGeneralStatus({
      currencies: next,
      text: ns.parseProfileGeneralStatus(myStatus).text,
    });
    updMy({ status: nextSt });
    setSaving(true);
    try {
      const wrote = await runWrite(repo.set("proxyPaymentCurrencies", next));
      if (!wrote.ok) throw new Error(wrote.error);
      if (
        Exit.isFailure(
          await publishStatus(new StatusDraft({ content: nextSt ?? "" })),
        )
      ) {
        await runWrite(
          setting === null
            ? repo.remove("proxyPaymentCurrencies")
            : repo.set("proxyPaymentCurrencies", setting),
        );
        throw new Error("publish failed");
      }
      ns.saveCachedStatus(kv, npub, nextSt ?? "", uc.nowSeconds());
    } catch (e) {
      updMy({ status: myStatus });
      setStatus(`${t("errorPrefix")}: ${String(e ?? "unknown")}`);
    } finally {
      setSaving(false);
    }
  };
  return {
    profileStatusIsSaving: saving,
    selectedProfileStatusCurrencies: selected,
    toggleProfileStatusCurrency,
  };
};
export const useProxyPaymentCurrenciesMigration = ({
  hydrated,
  setting,
  settingsRepository: repo,
  status,
}: {
  readonly setting: readonly string[] | null | undefined;
  readonly status: string | null;
  readonly settingsRepository: Pick<SettingsRepository, "set">;
  readonly hydrated: boolean;
}) => {
  const busy = useRef(false);
  useEffect(() => {
    if (!hydrated || setting !== null || busy.current) return;
    const cs = ns.parseProfileGeneralStatus(status).currencies;
    if (!cs.length) return;
    busy.current = true;
    void runWrite(repo.set("proxyPaymentCurrencies", cs)).then((out) => {
      busy.current = false;
      if (out.ok)
        Misc.emitMig(
          "ProxyPaymentCurrenciesMovedToSetting",
          `Carried proxy payment currencies ${cs.join(", ")} over from the profile status`,
          { currencies: cs },
        );
    });
  }, [hydrated, repo, setting, status]);
};
type Stranger = {
  npub: string;
  name: string | null;
  pictureUrl: string | null;
};
export const useStrangerProfile = (npub: string, enabled: boolean) => {
  const { fetchProfile } = LR.useLinkstrCommands();
  const { kv } = useV(ss.platformAtom);
  const [prof, setProf] = useState<Stranger | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const apply = (m: ProfileMetadata | null) =>
      alive &&
      m &&
      setProf({
        npub,
        name: uc.getBestNostrName(m),
        pictureUrl: ns.getProfilePictureUrl(m),
      });
    const c = ns.loadCachedProfile(kv, npub);
    if (c) apply(c.metadata);
    else void Misc.fetchAndCacheProfile(kv, fetchProfile, npub).then(apply);
    return () => void (alive = false);
  }, [enabled, fetchProfile, kv, npub]);
  return enabled && prof?.npub === npub ? prof : null;
};
