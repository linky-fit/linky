import { getPayableLightningInvoice } from "@linky-fit/linkshu";
import { ProfileMetadata } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { Exit, Struct } from "effect";
import { useEffect, useReducer } from "react";
import { reportAppLog } from "../../inspector/appLog";
import * as pc from "../../lib/profileCache";
import type { LifecyclePort } from "../../platform/ports";
import * as oc from "../../state/contacts/ownAddressClaim";
import * as prof from "../../state/contacts/profiles";
import { linkshuCommandsAtom } from "../../state/linkshu/commands";
import { platformAtom } from "../../state/platform";
import * as sess from "../../state/session/session";
import { makeNpubCashAuthHeader as npubAuth } from "../../state/wallet/npubCash";
import { getProfileNip05 } from "../../utils/nostrNip05";
import * as uc from "../../utils/npubCashUsernameClaim";
import { nowSeconds } from "../../utils/time";
import { useAsyncAtom, useRegistry } from "../helpers";
import { usePushToast } from "../shell";
import { useLatest } from "../useLatest";
import { useTranslation } from "../useTranslation";
import { useWalletInventory } from "../wallet/useWalletInventory";
import { useUpdateMyProfile } from "./useProfileEditor";

type Claim = oc.PendingOwnAddressClaim;
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const lo = (s?: string | null) => (s ?? "").trim().toLowerCase();
const log = (tag: string, summary: string, payload: unknown) =>
  reportAppLog({ tag, summary, payload });
const giveUpAt = (c: Claim) =>
  c.phase !== "claiming"
    ? null
    : c.refusal !== undefined
      ? 0
      : (getPayableLightningInvoice(c.invoice)?.expiresAtSec ?? 0);
export const OWN_ADDRESS_CLAIM_LOCK = {
  key: "linky.ownLightningAddressPurchase",
  ttlMs: 120_000,
};
export const holdingWalletWork = async <A>(
  lc: LifecyclePort,
  task: () => Promise<A>,
) => {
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
  const { kv } = LR.useAtomValue(platformAtom);
  const npub = LR.useAtomValue(sess.currentNpubAtom) ?? "";
  const reg = useRegistry();
  const claim = LR.useAtomValue(oc.pendingOwnAddressClaimAtom(npub));
  const remember = (next: Claim | null) => {
    if (!npub) return false;
    const ok = oc.writePendingOwnAddressClaim(kv, npub, next);
    if (ok) reg.set(oc.pendingOwnAddressClaimAtom(npub), next);
    return ok;
  };
  const readStored = () =>
    npub ? oc.readPendingOwnAddressClaim(kv, npub) : null;
  return { claim: npub ? claim : null, readStored, remember };
};
const useMelts = () => {
  const c = useAsyncAtom(linkshuCommandsAtom);
  return (inv: string) =>
    c
      ? c.readCashuMeltOperations(inv).catch(() => null)
      : Promise.resolve(null);
};
export const claimRefusalText = (
  t: ReturnType<typeof useTranslation>["t"],
  reason: string,
) =>
  reason === "This username is already taken"
    ? t("claimOwnLightningAddressTaken")
    : reason === "Username already set"
      ? t("claimOwnLightningAddressAlreadySet")
      : reason;
export const useOwnLightningAddressClaimDriver = (enabled: boolean) => {
  const { t } = useTranslation();
  const toast = usePushToast();
  const { config, kv, lifecycle } = LR.useAtomValue(platformAtom);
  const npub = LR.useAtomValue(sess.currentNpubAtom);
  const nsec = LR.useAtomValue(sess.currentNsecAtom);
  const pubkey = LR.useAtomValue(sess.currentPubkeyAtom);
  const { claim, readStored, remember } = useOwnAddressClaimStore();
  const melts = useMelts();
  const setMeta = LR.useAtomSet(prof.myProfileMetadataAtom);
  const updateMy = useUpdateMyProfile();
  const { fetchProfile, publishProfile } = LR.useLinkstrCommands();
  const setClaimed = LR.useAtomSet(prof.claimedOwnLightningAddressAtom);
  const nudge = LR.useAtomValue(oc.ownAddressClaimNudgeAtom);
  const ensure = async (ln: string) => {
    if (!npub || !pubkey) return false;
    const res = await fetchProfile(pubkey);
    if (Exit.isFailure(res)) return false;
    const rel = res.value.profile;
    const c = pc.loadCachedProfile(kv, npub);
    const cur =
      rel && (!c || rel.updatedAt > c.updatedAt)
        ? rel.metadata
        : (c?.metadata ?? null);
    const keep = (m: ProfileMetadata) => {
      pc.saveCachedProfile(kv, npub, m, nowSeconds());
      setMeta(m);
      updateMy({ lnAddress: ln });
      return true;
    };
    if (cur && lo(cur.lud16) === ln) return keep(cur);
    const nip05 = getProfileNip05(ln, cur?.nip05);
    const base = cur ? Struct.omit(cur, ["lud16", "nip05"]) : {};
    const next = new ProfileMetadata({
      ...base,
      lud16: ln,
      ...(nip05 ? { nip05 } : {}),
    });
    return Exit.isSuccess(await publishProfile(next)) && keep(next);
  };
  const passFn = async () => {
    const cur = readStored();
    if (!cur) return null;
    const step = await uc.advanceOwnAddressClaim(cur, {
      makeNip98AuthHeader: (u, m, p) => npubAuth(nsec, u, m, p),
      serverBaseUrl: config.npubCash.serverUrl,
      walletPaid: async (inv) => uc.isInvoicePaid((await melts(inv)) ?? []),
      ensureProfileNames: ensure,
    });
    if (!eq(readStored(), cur)) return null;
    const sum = `A linky.fit address claim pass: ${step.kind}`;
    log("profile.ownAddressClaimResumed", sum, {
      outcome: step.kind,
      username: cur.username,
    });
    if (step.kind === "keep") {
      if (!eq(step.claim, cur)) remember(step.claim);
    } else {
      remember(null);
      if (step.kind === "done") setClaimed(cur.lightningAddress);
      const failMsg =
        step.kind === "done"
          ? t("claimOwnLightningAddressCongratsTitle")
          : t("claimOwnLightningAddressFailedAfterPayment")
              .replace("{address}", cur.lightningAddress)
              .replace("{reason}", claimRefusalText(t, step.reason));
      toast(failMsg);
    }
    return step;
  };
  const latestPass = useLatest(
    async (): Promise<uc.OwnAddressClaimStep | "busy" | null> => {
      const out = await lifecycle.withTabLockIfFree({
        ...OWN_ADDRESS_CLAIM_LOCK,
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
    return () => {
      ac.abort();
      clearTimeout(tmr);
    };
  }, [claim, enabled, latestPass, nudge]);
};
export const useOwnAddressClaimGiveUp = () => {
  const { claim, readStored, remember } = useOwnAddressClaimStore();
  const melts = useMelts();
  const inv = useWalletInventory();
  const at = claim ? giveUpAt(claim) : null;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const ms = at === null ? 0 : (at - nowSeconds()) * 1000;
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
    if (open === null || open > nowSeconds()) return;
    if (s.refusal === undefined) {
      const ms = await melts(s.invoice);
      if (
        !ms ||
        !uc.isInvoiceCertainlyUnpaid(ms) ||
        !eq(readStored(), confirmed)
      )
        return;
    }
    const pay = { username: s.username, refusal: s.refusal ?? null };
    log(
      "profile.ownAddressClaimGivenUp",
      "User gave up a linky.fit address claim",
      pay,
    );
    remember(null);
  };
  const ok = at !== null && at <= nowSeconds() && claim?.phase === "claiming";
  return { available: ok && (claim.refusal !== undefined || unpaid), giveUp };
};
