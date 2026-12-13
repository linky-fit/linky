import { isLightningAddress } from "@linky-fit/linkshu";
import * as L from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as Sync from "@linky-fit/linksync";
import {
  advertisedProxyPaymentCurrencies as advCur,
  getBankPaymentOfferCurrency,
} from "@linky-fit/proxy-payment";
import { Effect, Exit } from "effect";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Translate } from "../i18n/index";
import * as BC from "../lib/contacts";
import { runWrite, type WriteOutcome } from "../lib/misc";
import * as CF from "../state/contacts";
import * as SS from "../state/session";
import * as G from "../state/shell";
import * as Pay from "../state/wallet";
import * as Fmt from "../utils";
import { useCashIntent } from "./collaboration";
import * as Messa from "./messages";
import * as H from "./misc";

type Cid = Sync.ContactId;
type Row = Fmt.ContactRowLike;
type Reg = ReturnType<typeof H.useRegistry>;
type Vis = {
  readonly pinned: readonly Row[];
  readonly conversations: readonly Row[];
  readonly others: readonly Row[];
};
const { useAtomValue: useV, useAtomSet: useSet } = LR;
const { logApp: log, trim } = SS;
const lo = (s?: string | null) => trim(s).toLowerCase();
const FORM = CF.contactFormAtom;
const STEP = CF.contactNewStepAtom;
const EMPTY = CF.makeEmptyContactForm;
const ser = Fmt.serializeContactGroups;
export type ContactsDestination =
  | { readonly kind: "contacts" | "contactNew" | "profile" }
  | { readonly kind: "contact" | "contactPay"; readonly id: Cid }
  | { readonly kind: "chat"; readonly id: string };
export type ContactsNavigate = (destination: ContactsDestination) => void;
export type DisplayContact = Row & {
  isUnknownContact?: boolean;
  unknownPubkeyHex?: string | null;
};
export interface ChatSelectedContact {
  chatPeerSeenAtSec?: number | null;
  chatPeerSeenSinceSec?: number | null;
  groupName?: string | null;
  id: string;
  isUnknownContact?: boolean;
  lnAddress?: string | null;
  name?: string | null;
  npub?: string | null;
  unknownPubkeyHex?: string | null;
}
export const SORT_COLLATOR = {
  usage: "sort",
  numeric: true,
  sensitivity: "variant",
} as const;
export const normNpub = (s?: string | null) =>
  Fmt.normalizeNpubIdentifier(s ?? "");
const pkOf = (n?: string | null): L.Pubkey | null => {
  const x = normNpub(n);
  return x ? L.decodeNpub(x) : null;
};
const patchF = (r: Reg, u: Partial<CF.ContactFormDraft>) =>
  r.update(FORM, (c) => ({ ...c, ...u }));
const clearF = (r: Reg, form?: Fmt.ContactFormState) =>
  patchF(r, { editingId: null, initial: null, ...(form && { form }) });
const toUnknown = (
  s: CF.UnknownSender,
  t: Translate,
): DisplayContact & { id: string } => {
  const { id, npub, unknownPubkeyHex } = s;
  const lbl =
    trim(s.profileName) ||
    (npub ? Fmt.formatShortNpub(npub) : t("unknownContactTitle"));
  const name = `${t("unknownContactNamePrefix")} ${lbl}`.trim();
  return {
    id,
    name,
    npub,
    lnAddress: null,
    groupName: null,
    isUnknownContact: true,
    unknownPubkeyHex,
  };
};
export const useContacts = () => useV(CF.contactsAtom);
export const useNostrStatusByNpub = () =>
  useV(CF.profileCacheAtom, (c) => c.statusByNpub);
export const useNostrPictureByNpub = () =>
  useV(CF.profileCacheAtom, (c) => c.pictureByNpub);
export const useProxyPaymentCurrenciesOf = () => {
  const [st, ps] = [useNostrStatusByNpub(), useV(CF.peerListingsAtom)];
  return useCallback(
    (n: string) => {
      const pk = L.decodeNpub(n);
      return advCur((pk && ps[pk]?.document) || null, st[n]);
    },
    [ps, st],
  );
};
export const useDisplayContacts = () => {
  const [cs, senders, { t }] = [
    useContacts(),
    useV(CF.unknownSendersAtom),
    H.useTranslation(),
  ];
  return useMemo(() => {
    const unknownContacts = senders.map((s) => toUnknown(s, t));
    const displayContacts: DisplayContact[] = [...cs, ...unknownContacts];
    const displayContactById = new Map<string, DisplayContact>();
    for (const c of displayContacts) {
      const id = trim(c.id);
      if (id) displayContactById.set(id, c);
    }
    return { displayContactById, displayContacts, unknownContacts };
  }, [cs, senders, t]);
};
export const useNpubMessageContactInfo = () => {
  const [cs, names, own] = [
    useContacts(),
    useV(CF.unknownNamesAtom),
    useV(SS.currentNpubAtom),
  ];
  const [pics, { lang, t }] = [useNostrPictureByNpub(), H.useTranslation()];
  return useCallback(
    (raw: string) => {
      const npub = normNpub(raw);
      if (!npub) return null;
      const known = cs.find((c) => normNpub(c.npub) === npub);
      const fb = Fmt.formatShortNpub(npub) || t("unknownContactTitle");
      const displayName = trim(known?.name) || names[npub] || fb;
      const pictureUrl =
        pics[npub] ?? BC.deriveDefaultProfile(npub, lang).pictureUrl ?? null;
      const isSaved = Boolean(known) || normNpub(own) === npub;
      return { displayName, isSaved, npub, pictureUrl };
    },
    [cs, lang, names, own, pics, t],
  );
};
export const useMentionContacts = (on: boolean) => {
  const [cs, curOf] = [useContacts(), useProxyPaymentCurrenciesOf()];
  return useMemo(
    () =>
      (on ? cs : []).flatMap((c) => {
        const [name, npub] = [trim(c.name), normNpub(c.npub)];
        if (!name || !npub) return [];
        const groupName = trim(c.groupName) || null;
        return [
          {
            name,
            npub,
            groupName,
            groupNames: Fmt.getContactGroups(c),
            statusNames: curOf(npub),
          },
        ];
      }),
    [cs, curOf, on],
  );
};
export const useProxyPaymentPayerContacts = () => {
  const [cs, curOf, pics] = [
    useContacts(),
    useProxyPaymentCurrenciesOf(),
    useNostrPictureByNpub(),
  ];
  const { lang } = H.useTranslation();
  return useMemo<Fmt.ProxyPaymentPayerContact[]>(() => {
    const col = new Intl.Collator(lang, SORT_COLLATOR);
    return cs
      .flatMap((contact) => {
        const npub = !Fmt.isDeletedContact(contact) && normNpub(contact.npub);
        const currencies = npub ? curOf(npub) : [];
        if (!npub || !currencies.length) return [];
        return [
          { contact, currencies, pictureUrl: BC.contactPictureUrl(npub, pics) },
        ];
      })
      .sort((a, b) => col.compare(a.contact.name ?? "", b.contact.name ?? ""));
  }, [cs, curOf, lang, pics]);
};
export const useProfileCache = () => {
  const [cache, set] = LR.useAtom(CF.profileCacheAtom);
  const setters = useMemo(() => {
    const of =
      <K extends keyof CF.ProfileCache>(
        k: K,
      ): React.Dispatch<React.SetStateAction<CF.ProfileCache[K]>> =>
      (a) =>
        set((c) => {
          const next = typeof a === "function" ? a(c[k]) : a;
          return next === c[k] ? c : { ...c, [k]: next };
        });
    return {
      setMetadataByNpub: of("metadataByNpub"),
      setPictureByNpub: of("pictureByNpub"),
      setStatusByNpub: of("statusByNpub"),
    };
  }, [set]);
  return { cache, ...setters };
};
export const useBankPaymentOfferContacts = (spd: string, v: Vis) => {
  const [curOf, pics] = [
    useProxyPaymentCurrenciesOf(),
    useNostrPictureByNpub(),
  ];
  const [out, cur] = [
    Messa.useRecentBankPaymentOfferOutcomes(),
    getBankPaymentOfferCurrency(spd),
  ];
  return useMemo(() => {
    if (!cur) return [];
    return [...v.pinned, ...v.conversations, ...v.others].flatMap((c) => {
      const npub = normNpub(c.npub);
      if (!npub || !curOf(npub).includes(cur)) return [];
      const pictureUrl = BC.contactPictureUrl(npub, pics);
      const recentBankPaymentOfferOutcomes = out.get(trim(c.id)) ?? [];
      return [{ ...c, pictureUrl, recentBankPaymentOfferOutcomes }];
    });
  }, [cur, curOf, out, pics, v.pinned, v.conversations, v.others]);
};
export const useChatContactById = (
  chatId: string | null,
): ChatSelectedContact | null => {
  const { displayContactById: byId } = useDisplayContacts();
  const [cs, names, bl, own] = [
    useContacts(),
    useV(CF.unknownNamesAtom),
    useV(CF.blockListAtom),
    useV(SS.currentPubkeyAtom),
  ];
  const { t } = H.useTranslation();
  return useMemo(() => {
    const id = trim(chatId);
    if (!id) return null;
    let src = byId.get(id);
    if (!src) {
      const pk = BC.readUnknownContactIdPubkey(id);
      if (!pk || pk === own || bl.includes(pk)) return null;
      const npub = L.encodeNpub(pk);
      src = toUnknown(
        { id, npub, unknownPubkeyHex: pk, profileName: names[npub] ?? null },
        t,
      );
    }
    const normId = trim(src.id);
    if (!normId) return null;
    const [npub, uPk, groupName] = [
      normNpub(src.npub),
      BC.normalizePubkeyHex(src.unknownPubkeyHex),
      trim(src.groupName),
    ];
    const sel = cs.find((c) => c.id === chatId);
    const [since, at] = [sel?.chatPeerSeenSinceSec, sel?.chatPeerSeenAtSec];
    return {
      id: normId,
      ...(groupName && { groupName }),
      ...(src.name !== undefined && { name: trim(src.name) || null }),
      ...(src.lnAddress !== undefined && {
        lnAddress: trim(src.lnAddress) || null,
      }),
      ...(npub && { npub }),
      ...(uPk && { unknownPubkeyHex: uPk }),
      ...(src.isUnknownContact === true && { isUnknownContact: true }),
      ...(since != null &&
        at != null && { chatPeerSeenSinceSec: since, chatPeerSeenAtSec: at }),
    };
  }, [bl, byId, chatId, cs, names, own, t]);
};
export const useSaveNpubContact = () => {
  const { reg, setStatus: st, t } = H.useUi();
  const save = H.useAsyncAtom(CF.saveNpubContactAtom);
  return useCallback(
    (raw: string, onFail?: () => void): CF.SavedNpubContact | null => {
      if (!save) return null;
      const npub = normNpub(raw);
      if (npub && npub === normNpub(reg.get(SS.currentNpubAtom)))
        return (st(t("contactIsYou")), null);
      return save(raw, (e) => (st(`${t("errorPrefix")}: ${e}`), onFail?.()));
    },
    [reg, save, st, t],
  );
};
export const useOpenContactPay = (nav: ContactsNavigate) => {
  const [r, setBack] = [
    H.useRegistry(),
    H.useSetNavIntent("contactPayBackToChat"),
  ];
  return (id: string, fromChat = false, intent: "pay" | "request" = "pay") => {
    const c = r.get(CF.contactsAtom).find((x) => x.id.trim() === id);
    if (!c) return;
    setBack(fromChat ? c.id : null);
    r.set(Pay.contactPaymentIntentAtom, intent);
    nav({ kind: "contactPay", id: c.id });
  };
};
export const useSetPubkeyBlocked = () => {
  const r = H.useRegistry();
  return (pk: L.Pubkey, on: boolean) => {
    (on ? BC.blockPubkey : BC.unblockPubkey)(r.get(SS.platformAtom).kv, pk);
    const [tag, sum] = on
      ? ["blockList.blocked", "Blocked a pubkey"]
      : ["blockList.unblocked", "Unblocked a pubkey"];
    log(tag, sum, { pubkey: pk }, { pubkey: [pk] });
    if (r.get(SS.currentNsecAtom)) void r.get(CF.syncMuteListAtom)();
  };
};
const useModeration = (nav: ContactsNavigate) => {
  const { reg: r, setStatus: st, t, toast } = H.useUi();
  const cmds = LR.useAtomSuspense(CF.contactsCommandsAtom).value;
  const blk = useSetPubkeyBlocked();
  const err = (e: string) => st(`${t("errorPrefix")}: ${e}`);
  const leave = () => (clearF(r, EMPTY()), nav({ kind: "contacts" }));
  const restore = (id: Cid, k: "contactUnblocked" | "contactRestored") =>
    void cmds
      .restoreContact(id)
      .then((res) => (res.ok ? st(t(k)) : err(res.error)));
  const block = async (id: Cid, pk: L.Pubkey) => {
    const row = r.get(CF.contactsAtom).find((x) => x.id === id);
    const del = row !== undefined && !Fmt.isDeletedContact(row);
    if (del) {
      const res = await cmds.deleteContact(id);
      if (!res.ok) return err(res.error);
    }
    blk(pk, true);
    leave();
    const onClick = () => {
      blk(pk, false);
      if (del) restore(id, "contactUnblocked");
      else st(t("contactUnblocked"));
    };
    toast(t("contactBlocked"), { actions: [{ label: t("undo"), onClick }] });
  };
  const remove = async (id: Cid) => {
    const pk = pkOf(r.get(CF.contactsAtom).find((x) => x.id === id)?.npub);
    const res = await cmds.deleteContact(id);
    if (!res.ok) return err(res.error);
    leave();
    const undo = {
      label: t("undo"),
      onClick: () => restore(id, "contactRestored"),
    };
    const actions = pk
      ? [undo, { label: t("blockContact"), onClick: () => void block(id, pk) }]
      : [undo];
    toast(t("contactDeleted"), { actions });
  };
  return { block, remove };
};
export const useBlockEditedContact = (
  id: Cid | null,
  nav: ContactsNavigate,
) => {
  const c = useContacts().find((x) => x.id === id);
  const { block } = useModeration(nav);
  const pk = pkOf(c?.npub);
  return id && c && pk ? () => void block(id, pk) : null;
};
export const useDeleteContact = (nav: ContactsNavigate) =>
  useModeration(nav).remove;
export const useOpenNewContactPage = (nav: ContactsNavigate) => {
  const r = H.useRegistry();
  return () => {
    r.set(Pay.payAmountAtom, "");
    r.set(STEP, "search");
    const p = r.get(CF.contactNewPrefillAtom);
    r.set(CF.contactNewPrefillAtom, null);
    const form = p
      ? {
          name: p.suggestedName ?? "",
          npub: p.npub ?? "",
          lnAddress: p.lnAddress,
          groups: [],
        }
      : EMPTY();
    clearF(r, form);
    nav({ kind: "contactNew" });
  };
};
export const useOpenContactDetail = (nav: ContactsNavigate) => {
  const [r, setBack] = [
    H.useRegistry(),
    H.useSetNavIntent("contactPayBackToChat"),
  ];
  return (c: {
    readonly id?: string | null;
    readonly isUnknownContact?: boolean;
  }) => {
    const id = trim(c.id);
    if (!id) return;
    setBack(null);
    if (c.isUnknownContact) return nav({ kind: "chat", id });
    const k = r.get(CF.contactsAtom).find((x) => x.id.trim() === id);
    if (!k) return nav({ kind: "contacts" });
    if (trim(k.npub)) return nav({ kind: "chat", id: k.id });
    if (trim(k.lnAddress)) {
      r.set(Pay.contactPaymentIntentAtom, "pay");
      return nav({ kind: "contactPay", id: k.id });
    }
    nav({ kind: "contact", id: k.id });
  };
};
export const useOpenContactCandidate = (nav: ContactsNavigate) => {
  const [r, open] = [H.useRegistry(), useOpenContactDetail(nav)];
  return (c: ContactSearchCandidate) => {
    if (c.isSelf) return nav({ kind: "profile" });
    if (c.existingContactId) return open({ id: c.existingContactId });
    const id = BC.buildUnknownContactId(L.decodeNpub(c.npub));
    if (!id) return;
    if (c.name)
      r.update(CF.unknownNamesAtom, (m) => ({ ...m, [c.npub]: c.name }));
    if (c.pictureUrl)
      r.update(CF.profileCacheAtom, (m) => ({
        ...m,
        pictureByNpub: { ...m.pictureByNpub, [c.npub]: c.pictureUrl },
      }));
    nav({ kind: "chat", id });
  };
};
export const useUnknownSenderActions = (
  sel: ChatSelectedContact | null,
  nav: ContactsNavigate,
) => {
  const { reg: r, setStatus: st, t } = H.useUi();
  const [save, msgs, blk] = [
    useSaveNpubContact(),
    Messa.useMessagesCommands(),
    useSetPubkeyBlocked(),
  ];
  const conversations = H.useConversationsRepository();
  const unknownSenders = H.useUnknownSendersRepository();
  const rm = Messa.useMessageWrites({
    conversations,
    unknownSenders,
  }).removeLocalNostrMessagesByContactId;
  return {
    addUnknownContactFromChat: async () => {
      if (!sel?.isUnknownContact) return;
      const [id, npub] = [sel.id.trim(), normNpub(sel.npub)];
      if (!id || !npub) return st(t("chatUnknownContactAddFailed"));
      const saved = save(npub);
      if (!saved) return;
      if (saved.created)
        return r.set(CF.pendingUnknownContactAddAtom, {
          sourceContactId: id,
          targetNpub: npub,
        });
      void msgs?.reassignContactMessages(id, saved.contact.id);
      st(t("contactSaved"));
      nav({ kind: "chat", id: saved.contact.id });
    },
    blockUnknownContactFromChat: async () => {
      if (!sel?.isUnknownContact) return;
      const id = sel.id.trim();
      const pk = BC.normalizePubkeyHex(sel.unknownPubkeyHex) ?? pkOf(sel.npub);
      if (!id || !pk) return;
      blk(pk, true);
      rm(id);
      st(t("chatUnknownContactBlocked"));
      nav({ kind: "contacts" });
    },
  };
};
export const useOpenNpubMessageContact = (nav: ContactsNavigate) => {
  const { reg: r, setStatus: st, t } = H.useUi();
  const [save, openSaved] = [
    useSaveNpubContact(),
    H.useSetNavIntent("openSavedContactNpub"),
  ];
  return (raw: string) => {
    const npub = normNpub(raw);
    if (!npub) return;
    const hit = r
      .get(CF.contactsAtom)
      .find((c) => !Fmt.isDeletedContact(c) && normNpub(c.npub) === npub);
    if (hit?.id) return nav({ kind: "contact", id: hit.id });
    if (npub === normNpub(r.get(SS.currentNpubAtom)))
      return nav({ kind: "profile" });
    const saved = save(npub);
    if (!saved) return;
    openSaved(saved.npub);
    st(t("contactSaved"));
  };
};
export interface ContactSearchCandidate {
  existingContactId?: string;
  isSelf?: boolean;
  isExactMatch: boolean;
  lnAddress: string;
  name: string;
  nip05: string;
  nip05Verified: boolean;
  npub: string;
  pictureUrl: string | null;
  query: string;
  usesLinky: boolean;
}
type Cand = ContactSearchCandidate;
type Exact =
  | { kind: "resolved"; contact: Cand }
  | { kind: "error"; identifier: string }
  | { kind: "none" };
type Fb = {
  name: string;
  lnAddress: string;
  isExactMatch: boolean;
  verifiedNip05?: string;
};
const directNpub = (v: string) => {
  const n = normNpub(v);
  return n && /^npub1/i.test(n) && L.decodeNpub(n) ? n : null;
};
const isExact = (q: string) =>
  Boolean(directNpub(q) || Fmt.parseNip05IdentifierInput(q));
const useCands = (cs: readonly Row[], own: string | null) => {
  const reg = H.useRegistry();
  const { fetchProfile } = LR.useLinkstrCommands();
  const toSearchCandidate = (
    npub: string,
    m: L.ProfileMetadata | null,
    query: string,
    fb: Fb,
  ): Cand => {
    const existingContactId = cs.find((c) => normNpub(c.npub) === npub)?.id;
    const isSelf = npub === normNpub(own);
    const lnAddress =
      BC.getContactPublicProfile(npub, m).lnAddress || fb.lnAddress;
    const name = (m ? Fmt.getBestNostrName(m) : null) ?? fb.name;
    const nip05 = fb.verifiedNip05 ?? trim(m?.nip05);
    const usesLinky =
      (m !== null && BC.isLinkyProfile(m)) || BC.isLinkyAddress(lnAddress);
    return {
      ...(existingContactId && { existingContactId }),
      ...(isSelf && { isSelf }),
      isExactMatch: fb.isExactMatch,
      lnAddress,
      name,
      nip05,
      nip05Verified: fb.verifiedNip05 !== undefined,
      npub,
      pictureUrl: BC.getProfilePictureUrl(m),
      query,
      usesLinky,
    };
  };
  const resolveExactContact = async (
    raw: string,
    onCand: (c: Cand) => void,
  ): Promise<Exact> => {
    const { kv, config } = reg.get(SS.platformAtom);
    const finish = async (npub: string, fb: Omit<Fb, "isExactMatch">) => {
      const mk = (m: L.ProfileMetadata | null) =>
        toSearchCandidate(npub, m, raw, { ...fb, isExactMatch: true });
      const cached = BC.loadCachedProfile(kv, npub)?.metadata ?? null;
      onCand(mk(cached));
      const p = H.fetchAndCacheProfile(kv, fetchProfile, npub).then((m) => {
        const c = mk(m ?? cached);
        return (onCand(c), c);
      });
      const hit = await Promise.race([
        p,
        new Promise<null>((r) => setTimeout(() => r(null), 3000)),
      ]);
      return { contact: hit ?? mk(cached), kind: "resolved" as const };
    };
    const direct = directNpub(raw);
    if (direct) return finish(direct, { lnAddress: "", name: "" });
    if (!Fmt.parseNip05IdentifierInput(raw)) return { kind: "none" };
    const pre = BC.getContactQueryPrefill(raw);
    const opts = {
      proxyOrigin: config.lnurlProxyOrigin,
      signal: AbortSignal.timeout(3000),
    };
    const r = await Fmt.resolveNip05Input(raw, opts);
    if (r.kind !== "resolved")
      return r.kind === "error" && !pre.lnAddress
        ? { identifier: r.identifier.identifier, kind: "error" }
        : { kind: "none" };
    const { identifier: id } = r;
    const defLn = id.domain === Fmt.DEFAULT_NIP05_DOMAIN ? id.identifier : "";
    return finish(r.npub, {
      lnAddress: pre.lnAddress || defLn,
      name: pre.name ? id.localPart : "",
      verifiedNip05: id.identifier,
    });
  };
  return { resolveExactContact, toSearchCandidate };
};
const DISCOVERY = {
  activeWindowSeconds: 3600,
  activityKinds: [30315],
  authorScanLimit: 200,
};
const pickSug = (
  hits: readonly {
    readonly pubkey: L.Pubkey;
    readonly metadata: L.ProfileMetadata;
  }[],
  known: Set<string>,
) => {
  const out: CF.ContactSuggestionCandidate[] = [];
  for (const { pubkey, metadata: m } of hits) {
    if (out.length >= 3) break;
    const npub = L.encodeNpub(pubkey);
    if (known.has(npub) || !BC.isLinkyProfile(m)) continue;
    const displayLnAddress = trim(m.lud16) || trim(m.lud06);
    const lnAddress = BC.omitSyntheticContactLightningAddress(
      displayLnAddress,
      npub,
    );
    const name =
      Fmt.getBestNostrName(m) ?? (lnAddress || Fmt.formatShortNpub(npub));
    out.push({
      displayLnAddress,
      lnAddress,
      name,
      npub,
      pictureUrl: BC.getProfilePictureUrl(m),
      query: lnAddress || npub,
    });
  }
  return out;
};
type Screen = "contactNew" | "contactEdit" | "other";
type Fld = "name" | "lnAddress";
type Patch = { -readonly [K in keyof Sync.ContactPatch]: Sync.ContactPatch[K] };
type Hit = L.ProfileSearchHit;
type Kv = Parameters<typeof BC.loadCachedProfile>[0];
export type ContactSearchResult =
  | { kind: "empty" }
  | { kind: "error"; identifier: string }
  | { kind: "found"; contacts: Cand[] }
  | { kind: "not_found"; query: string };
type Res = ContactSearchResult;
interface EditorParams {
  contacts: readonly Row[];
  contactsRepository: Pick<Sync.ContactsRepository, "insert" | "update">;
  currentNpub: string | null;
  restoreContact: (id: Cid) => Promise<WriteOutcome>;
  screen: Screen;
  navigate: ContactsNavigate;
  selectedContactMetadata: L.ProfileMetadata | null | undefined;
  selectedContact: (Row & { id: Cid }) | null;
  setStatus: (status: string) => void;
  t: Translate;
}
type Ctx = EditorParams &
  ReturnType<typeof useCands> & {
    reg: Reg;
    searchProfiles: ReturnType<typeof LR.useLinkstrCommands>["searchProfiles"];
  };
const KS = [
  "name",
  "lnAddress",
  "npub",
  "groupName",
  "groupNamesJson",
] as const;
const KS4 = ["name", "npub", "lnAddress", "groupName"] as const;
const isOv = (v: string, pv: string, ci?: boolean) =>
  Boolean(v) && (ci ? v.toLowerCase() !== pv.toLowerCase() : v !== pv);
const cacheOf = (kv: Kv, n: string | null) =>
  n ? BC.loadCachedProfile(kv, n)?.metadata : undefined;
const err = (x: Ctx, e: string) => x.setStatus(`${x.t("errorPrefix")}: ${e}`);
const goContacts = (x: Ctx) => {
  clearF(x.reg, EMPTY());
  x.reg.set(STEP, "search");
  x.navigate({ kind: "contacts" });
};
const doneNew = (x: Ctx, id: Cid, k: "contactSaved" | "contactRestored") => {
  x.reg.set(CF.recentlyAddedContactIdAtom, id);
  x.setStatus(x.t(k));
  goContacts(x);
};
const insertNew = async (x: Ctx, c: Omit<Sync.ContactInsert, "id">) => {
  const id = Sync.createId<"Contact">();
  const r = await runWrite(x.contactsRepository.insert({ id, ...c }));
  if (r.ok) doneNew(x, id, "contactSaved");
  else err(x, r.error);
};
const withSaving = async (r: Reg, fn: () => Promise<void>) => {
  patchF(r, { saving: true });
  try {
    await fn();
  } finally {
    patchF(r, { saving: false });
  }
};
const checkDup = async (x: Ctx, npub: string, editId: Cid | null) => {
  if (npub && npub === normNpub(x.currentNpub))
    return (
      x.setStatus(x.t("contactIsYou")),
      x.navigate({ kind: "profile" }),
      true
    );
  const dup = npub
    ? x.contacts.find((c) => c.id !== editId && normNpub(c.npub) === npub)
    : undefined;
  if (!dup?.id) return false;
  const id = Sync.ContactId.orThrow(dup.id);
  if (!editId && Fmt.isDeletedContact(dup)) {
    await withSaving(x.reg, async () => {
      const r = await x.restoreContact(id);
      if (r.ok) doneNew(x, id, "contactRestored");
      else err(x, r.error);
    });
    return true;
  }
  return (
    x.setStatus(x.t("contactExists")),
    x.navigate({ kind: "contact", id }),
    true
  );
};
const mergeCands = (exact: Cand | null, hits: Cand[]) => {
  const out: Cand[] = exact ? [exact] : [];
  const ver = exact?.nip05Verified ? exact.nip05.toLowerCase() : null;
  for (const c of hits) {
    if (out.length >= 6) break;
    if (
      !out.some((k) => k.npub === c.npub) &&
      (!ver || c.nip05.toLowerCase() !== ver)
    )
      out.push(c);
  }
  return out;
};
const saveContact = async (x: Ctx) => {
  const d = x.reg.get(FORM);
  if (d.saving) return;
  const { kv, config: cfg } = x.reg.get(SS.platformAtom);
  const f = d.form;
  const [name, raw] = [f.name.trim(), f.npub.trim()];
  let lnAddress = f.lnAddress.trim();
  if (!name && !raw && !lnAddress) return x.setStatus(x.t("fillAtLeastOne"));
  await withSaving(x.reg, async () => {
    let npub = raw ? (normNpub(raw) ?? raw) : "";
    if (raw) {
      const r = await Fmt.resolveNip05Input(raw, {
        proxyOrigin: cfg.lnurlProxyOrigin,
      });
      if (r.kind === "resolved") {
        npub = r.npub;
        if (!lnAddress && r.identifier.domain === Fmt.DEFAULT_NIP05_DOMAIN)
          lnAddress = r.identifier.identifier;
      } else if (r.kind !== "none") {
        const k =
          r.kind === "not_found" ? "nip05NotFound" : "nip05ResolveFailed";
        return x.setStatus(
          x.t(k).replace("{identifier}", r.identifier.identifier),
        );
      }
    }
    const id = d.editingId;
    if (await checkDup(x, npub, id)) return;
    const p = BC.toContactTextFields({
      name,
      npub,
      lnAddress,
      groupName: f.groups[0] ?? "",
      groupNamesJson: f.groups.length ? ser(f.groups) : null,
    });
    const [cached, sel] = [cacheOf(kv, npub), x.selectedContact];
    const pub =
      id && sel && npub && normNpub(sel.npub) === npub
        ? BC.resolveContactProfile(sel, cached)
        : BC.getContactPublicProfile(npub, cached);
    const [nOv, lOv] = [
      isOv(name, pub.name),
      isOv(lnAddress, pub.lnAddress, true),
    ];
    if (!id) {
      const [n, l] = [
        p.name ?? BC.toContactText(pub.name),
        p.lnAddress ?? BC.toContactText(pub.lnAddress),
      ];
      return await insertNew(x, {
        ...(n && { name: n }),
        ...(p.name && nOv && { nameSetByUser: true }),
        ...(p.npub && { npub: p.npub }),
        ...(l && { lnAddress: l }),
        ...(p.lnAddress && lOv && { lnAddressSetByUser: true }),
        ...(p.groupName && { groupName: p.groupName }),
        ...(p.groupNamesJson && { groupNamesJson: p.groupNamesJson }),
      });
    }
    const i = d.initial;
    const out: Patch = i?.id === id ? {} : { ...p };
    if (i?.id === id) {
      const prev = {
        name: i.name,
        lnAddress: i.lnAddress,
        npub: i.npub,
        groupName: i.groups[0] ?? "",
        groupNamesJson: i.groups.length ? ser(i.groups) : "",
      };
      for (const k of KS) if ((prev[k] || "") !== (p[k] ?? "")) out[k] = p[k];
      if (out.npub !== undefined) {
        if (!name && !sel?.nameSetByUser) out.name = null;
        if (!lnAddress && !sel?.lnAddressSetByUser) out.lnAddress = null;
      }
    }
    if (out.name !== undefined) {
      out.nameSetByUser = nOv || null;
      if (!nOv) out.name = BC.toContactText(pub.name);
    }
    if (out.lnAddress !== undefined) {
      out.lnAddressSetByUser = lOv || null;
      if (!lOv) out.lnAddress = BC.toContactText(pub.lnAddress);
    }
    if (Object.keys(out).length) {
      const res = await runWrite(x.contactsRepository.update(id, out));
      if (!res.ok) return err(x, res.error);
    }
    x.setStatus(x.t("contactUpdated"));
    if (x.screen === "contactEdit") x.navigate({ kind: "contact", id });
    else goContacts(x);
  });
};
const searchContacts = async (
  x: Ctx,
  q?: string,
  onProg?: (r: Res) => void,
): Promise<Res> => {
  const { kv, config: cfg } = x.reg.get(SS.platformAtom);
  const raw =
    x.screen === "contactNew"
      ? Fmt.normalizeContactSearchQuery(q ?? x.reg.get(FORM).form.npub)
      : "";
  if (!raw) return { kind: "empty" };
  let exact: Cand | null = null;
  let hits: Cand[] = [];
  const prog = () => {
    const contacts = mergeCands(exact, hits);
    if (contacts.length) onProg?.({ contacts, kind: "found" });
  };
  const fb = { isExactMatch: false, lnAddress: "", name: "" };
  const toC = (h: Hit) => {
    const n = L.encodeNpub(h.pubkey);
    BC.saveCachedProfile(kv, n, h.metadata, h.updatedAt);
    return x.toSearchCandidate(n, h.metadata, raw, fb);
  };
  const relay = async () => {
    if (/^npub1/i.test(normNpub(raw) ?? "")) return;
    const { searchRelays } = Fmt.makeNostrRelays(cfg.nostrRelays);
    const onHits = (hs: readonly Hit[]) => ((hits = hs.map(toC)), prog());
    const options = {
      limit: 6,
      searchRelays,
      preferredDomains: [Fmt.DEFAULT_NIP05_DOMAIN],
      onHits,
    };
    const ex = await x.searchProfiles({ query: raw, options });
    if (Exit.isSuccess(ex)) hits = ex.value.map(toC);
  };
  const [exRes] = await Promise.all([
    x.resolveExactContact(raw, (c) => ((exact = c), prog())),
    relay(),
  ]);
  const contacts = mergeCands(exact, hits);
  if (contacts.length) return { contacts, kind: "found" };
  return exRes.kind === "error"
    ? { identifier: exRes.identifier, kind: "error" }
    : { kind: "not_found", query: raw };
};
const addCand = async (x: Ctx, c: Cand) => {
  if (x.reg.get(FORM).saving) return;
  const npub = normNpub(c.npub);
  const pNpub = npub ? BC.toContactText(npub) : null;
  if (!npub || !pNpub) return x.setStatus(x.t("contactIdentifierInvalid"));
  if (await checkDup(x, npub, null)) return;
  const [name, ln] = [BC.toContactText(c.name), BC.toContactText(c.lnAddress)];
  await withSaving(x.reg, () =>
    insertNew(x, {
      npub: pNpub,
      ...(name && { name }),
      ...(ln && { lnAddress: ln }),
    }),
  );
};
const resetField = (x: Ctx, f: Fld) => {
  const d = x.reg.get(FORM);
  const id = d.editingId;
  if (x.screen !== "contactEdit" || !id) return;
  const npub = normNpub(d.form.npub);
  const m = cacheOf(x.reg.get(SS.platformAtom).kv, npub) ?? null;
  const up: Patch =
    f === "name"
      ? {
          name: BC.toContactText(m ? Fmt.getBestNostrName(m) : null),
          nameSetByUser: null,
        }
      : {
          lnAddress: BC.toContactText(
            BC.getContactPublicProfile(npub, m).lnAddress,
          ),
          lnAddressSetByUser: null,
        };
  void runWrite(x.contactsRepository.update(id, up));
  x.reg.update(FORM, (c) => ({
    ...c,
    form: { ...c.form, [f]: "" },
    initial: c.initial?.id === id ? { ...c.initial, [f]: "" } : c.initial,
  }));
};
const formKey = (s: Fmt.ContactFormState) =>
  JSON.stringify([
    s.name.trim(),
    s.npub.trim(),
    s.lnAddress.trim(),
    ser(s.groups),
  ]);
export const useContactEditorParams = ({
  screen,
  selectedContactId: sid,
  navigate,
}: {
  readonly screen: Screen;
  readonly selectedContactId: string | null;
  readonly navigate: ContactsNavigate;
}): EditorParams => {
  const [{ kv }, contacts, metas] = [
    useV(SS.platformAtom),
    useContacts(),
    useV(CF.profileCacheAtom, (c) => c.metadataByNpub),
  ];
  const sel = sid ? (contacts.find((c) => c.id === sid) ?? null) : null;
  const npub = normNpub(sel?.npub);
  const meta = useMemo(
    () =>
      !npub
        ? undefined
        : Object.hasOwn(metas, npub)
          ? metas[npub]
          : cacheOf(kv, npub),
    [kv, metas, npub],
  );
  const { restoreContact } = LR.useAtomSuspense(CF.contactsCommandsAtom).value;
  return {
    contacts,
    contactsRepository: H.useContactsRepository(),
    currentNpub: useV(SS.currentNpubAtom),
    navigate,
    restoreContact,
    screen,
    selectedContact: sel,
    selectedContactMetadata: meta,
    setStatus: H.useSetStatus(),
    t: H.useTranslation().t,
  };
};
export const useContactEditorWatchers = (p: EditorParams) => {
  const reg = H.useRegistry();
  const pre = useV(CF.contactNewPrefillAtom);
  const prevRef = useRef<Screen | null>(null);
  const seedRef = useRef<Cid | null>(null);
  const [readSaved, setSaved] = [
    H.useReadNavIntent("openSavedContactNpub"),
    H.useSetNavIntent("openSavedContactNpub"),
  ];
  const { screen, selectedContact: sel, selectedContactMetadata: meta } = p;
  const setSug = useSet(CF.contactSuggestionsAtom);
  const hasRelays = (useV(LR.linkstrConfigAtom)?.readRelays.length ?? 0) > 0;
  const { discoverActiveProfiles } = LR.useLinkstrCommands();
  const knownKey = [
    ...new Set([
      ...p.contacts.flatMap((c) =>
        !Fmt.isDeletedContact(c) ? (normNpub(c.npub) ?? []) : [],
      ),
      ...(normNpub(p.currentNpub) ?? []),
    ]),
  ]
    .sort()
    .join("\n");
  useEffect(() => {
    if (screen !== "contactNew" || !hasRelays)
      return setSug((c) => (c.length ? [] : c));
    const known = new Set(knownKey ? knownKey.split("\n") : []);
    let dead = false;
    void discoverActiveProfiles(DISCOVERY)
      .then(
        (ex) =>
          !dead && setSug(Exit.isSuccess(ex) ? pickSug(ex.value, known) : []),
      )
      .catch(() => !dead && setSug([]));
    return () => void (dead = true);
  }, [discoverActiveProfiles, hasRelays, knownKey, screen, setSug]);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = screen;
    if (screen !== "contactEdit" || !sel) seedRef.current = null;
    if (screen === "contactNew") {
      if (pre) {
        clearF(reg, {
          name: pre.suggestedName ?? "",
          npub: pre.npub ?? "",
          lnAddress: pre.lnAddress,
          groups: [],
        });
        reg.set(CF.contactNewPrefillAtom, null);
      } else if (prev !== "contactNew") {
        clearF(reg, EMPTY());
        reg.set(STEP, "search");
      } else clearF(reg);
      return;
    }
    if (screen !== "contactEdit") return;
    if (!sel) return clearF(reg, EMPTY());
    if (seedRef.current === sel.id) return;
    seedRef.current = sel.id;
    const r = BC.resolveContactProfile(sel, meta);
    const form = {
      name: r.localName,
      npub: sel.npub ?? "",
      lnAddress: r.localLnAddress,
      groups: Fmt.getContactGroups(sel),
    };
    patchF(reg, { editingId: sel.id, initial: { id: sel.id, ...form }, form });
  }, [meta, pre, reg, screen, sel]);
  useEffect(() => {
    const t = normNpub(readSaved());
    const hit = t ? p.contacts.find((c) => normNpub(c.npub) === t) : undefined;
    if (!hit?.id) return;
    setSaved(null);
    p.navigate({ kind: "contact", id: Sync.ContactId.orThrow(hit.id) });
  }, [p, readSaved, setSaved]);
};
export const useContactEditor = (p: EditorParams) => {
  const [reg, { kv }, d, contactSuggestions] = [
    H.useRegistry(),
    useV(SS.platformAtom),
    useV(FORM),
    useV(CF.contactSuggestionsAtom),
  ];
  const [contactNewStep, setContactNewStep] = LR.useAtom(STEP);
  const { searchProfiles } = LR.useLinkstrCommands();
  const cands = useCands(p.contacts, p.currentNpub);
  const ref = H.useLatest<Ctx>({ ...p, ...cands, reg, searchProfiles });
  const actions = useMemo(
    () => ({
      handleSaveContact: () => saveContact(ref.current),
      searchNewContact: (q?: string, onP?: (r: Res) => void) =>
        searchContacts(ref.current, q, onP),
      addNewContactFromSearchResult: (c: Cand) => addCand(ref.current, c),
      addNewContactFromIdentifier: async (id: string) => {
        const r = await searchContacts(ref.current, id);
        const x = ref.current;
        if (r.kind === "found" && r.contacts[0])
          await addCand(x, r.contacts[0]);
        else if (r.kind === "error")
          x.setStatus(
            x.t("nip05ResolveFailed").replace("{identifier}", r.identifier),
          );
        else if (r.kind === "not_found")
          x.setStatus(x.t("contactSearchNoResult"));
      },
      resetEditedContactFieldFromNostr: (f: Fld) => resetField(ref.current, f),
      setForm: (a: React.SetStateAction<Fmt.ContactFormState>) =>
        reg.update(FORM, (c) => ({
          ...c,
          form: typeof a === "function" ? a(c.form) : a,
        })),
    }),
    [ref, reg],
  );
  const [sel, meta] = [p.selectedContact, p.selectedContactMetadata];
  const selectedContactPublicProfile = useMemo(() => {
    const npub = normNpub(d.form.npub);
    if (!npub) return { lnAddress: "", name: "" };
    if (sel && normNpub(sel.npub) === npub) {
      const { lnAddress, name } = BC.resolveContactProfile(sel, meta);
      return { lnAddress, name };
    }
    return BC.getContactPublicProfile(npub, cacheOf(kv, npub));
  }, [d.form.npub, kv, meta, sel]);
  const { editingId, initial: i, form: f } = d;
  const any = Boolean(f.name.trim() || f.npub.trim() || f.lnAddress.trim());
  const dirty = i?.id === editingId && formKey(f) !== formKey(i);
  return {
    ...actions,
    contactEditsSavable: Boolean(
      editingId && p.screen === "contactEdit" && any && dirty,
    ),
    contactNewStep,
    contactSuggestions,
    editingId,
    form: f,
    isSavingContact: d.saving,
    selectedContactPublicProfile,
    setContactNewStep,
  };
};
type State = {
  busy: boolean;
  err: string | null;
  manual: string | null;
  res: { contacts: Cand[]; query: string } | null;
};
const IDLE: State = { busy: false, err: null, manual: null, res: null };
export const useContactSearch = (p: {
  readonly query: string;
  readonly searchNewContact: (
    q?: string,
    onP?: (r: Res) => void,
  ) => Promise<Res>;
  readonly step: Fmt.ContactNewStep;
  readonly t: Translate;
}) => {
  const [st, setSt] = useState<State>(IDLE);
  const m = useRef({ last: "", q: "", seq: 0 });
  const q = p.query.trim();
  const deps = H.useLatest({ search: p.searchNewContact, q, t: p.t });
  useEffect(() => void (m.current.q = q), [q]);
  const patch = useCallback(
    (u: Partial<State>) => setSt((c) => ({ ...c, ...u })),
    [],
  );
  const clearSearchFeedback = () =>
    patch({ err: null, manual: null, res: null });
  const runSearch = useCallback(
    async (query = deps.current.q, opts?: { silentEmpty?: boolean }) => {
      const text = query.trim();
      const { search, t } = deps.current;
      if (!text)
        return setSt((c) => ({
          ...c,
          err: opts?.silentEmpty ? c.err : t("contactSearchEmpty"),
          manual: null,
          res: null,
        }));
      const seq = ++m.current.seq;
      m.current.last = text;
      setSt({ ...IDLE, busy: true });
      const show = (r: Res) => {
        if (seq === m.current.seq && m.current.q === text && r.kind === "found")
          patch({ manual: null, res: { contacts: r.contacts, query: text } });
      };
      const r = await search(text, show);
      if (seq !== m.current.seq) return;
      if (m.current.q !== text) return patch({ busy: false });
      if (r.kind === "found")
        setSt({ ...IDLE, res: { contacts: r.contacts, query: text } });
      else if (r.kind === "error")
        setSt({
          ...IDLE,
          err: t("nip05ResolveFailed").replace("{identifier}", r.identifier),
        });
      else if (r.kind === "not_found")
        patch({ busy: false, err: null, manual: text });
      else patch({ busy: false });
    },
    [deps, patch],
  );
  useEffect(() => {
    if (p.step !== "search") return;
    if (!q) return patch({ manual: null, res: null });
    if (st.res?.query === q || m.current.last === q) return;
    const id = setTimeout(() => void runSearch(q, { silentEmpty: true }), 900);
    return () => clearTimeout(id);
  }, [p.step, patch, q, runSearch, st.res?.query]);
  const isLn = isLightningAddress(q);
  return {
    canCreateContactFromSearch:
      Boolean(q) && (isLn || (!st.res && st.manual === q && !st.busy)),
    clearSearchFeedback,
    queryIsLightningAddress: isLn,
    queryTyped: () => ((m.current.last = ""), clearSearchFeedback()),
    runSearch,
    searchError: st.err,
    searchPasted: (s: string) => ((m.current.q = s), void runSearch(s)),
    searchQuery: q,
    searchResults: st.res,
    showSearchLoader:
      Boolean(q) && (st.busy || (!st.res && !st.err && st.manual !== q)),
  };
};
export interface ContactSummary {
  deleted: boolean;
  id: string;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
}
export const useContactSummaries = (): Map<string, ContactSummary> => {
  const rows = H.useContactRows();
  return useMemo(() => {
    const m = new Map<string, ContactSummary>();
    for (const r of rows) {
      const id = Fmt.asNonEmptyString(r.id);
      if (!id || m.has(id)) continue;
      m.set(id, {
        deleted: Fmt.isDeletedContact(r),
        id,
        lnAddress: Fmt.asNonEmptyString(r.lnAddress),
        name: Fmt.asNonEmptyString(r.name),
        npub: Fmt.asNonEmptyString(r.npub),
      });
    }
    return m;
  }, [rows]);
};
export const isPayableContact = (c: ContactSummary): boolean =>
  !c.deleted && (c.npub !== null || c.lnAddress !== null);
export const contactSummaryLabel = (c: ContactSummary): string =>
  c.name ?? c.lnAddress ?? (c.npub ? Fmt.formatShortNpub(c.npub) : "?");
const parseS = BC.parseStatusFilterValue;
export const useContactsListView = (onContactsTab: boolean) => {
  const { lang, t } = H.useTranslation();
  const [g, setG] = LR.useAtom(CF.activeContactGroupAtom);
  const [search, unread, grps] = [
    useV(CF.contactsSearchAtom),
    useV(CF.unreadByContactIdAtom),
    useV(CF.contactGroupsAtom),
  ];
  const [{ displayContacts: cs }, curOf] = [
    useDisplayContacts(),
    useProxyPaymentCurrenciesOf(),
  ];
  const [lastMsg, pinId] = [
    useV(CF.lastVisibleMessageByContactIdAtom),
    useV(CF.recentlyAddedContactIdAtom) ?? "",
  ];
  const { items, sCnt, sCurs } = useMemo(() => {
    const sCnt = new Map<string, number>();
    const items = cs.map((c) => {
      const gs = Fmt.getContactGroups(c);
      const npub = normNpub(c.npub);
      const curs: readonly string[] = npub ? curOf(npub) : [];
      if (!Fmt.isDeletedContact(c))
        for (const x of curs) sCnt.set(x, (sCnt.get(x) ?? 0) + 1);
      const hay = [
        c.name,
        c.npub,
        c.lnAddress,
        c.unknownPubkeyHex,
        ...gs,
        ...curs,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return { contact: c, idKey: trim(c.id), gs, curs, hay };
    });
    const sCurs = [...sCnt.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([c]) => c);
    return { items, sCnt, sCurs };
  }, [cs, curOf]);
  useEffect(() => {
    if (!g || g === Fmt.NO_GROUP_FILTER) return;
    const ok = BC.isStatusFilterValue(g)
      ? sCurs.includes(parseS(g) ?? "")
      : grps.groupNames.includes(g);
    if (!ok) setG(null);
  }, [g, grps.groupNames, sCurs, setG]);
  const contactFilterOptions = useMemo(() => {
    const { groupCounts: gc, groupNames: gn, ungroupedCount: ug } = grps;
    const opts = [
      ...(ug > 0
        ? [{ count: ug, label: t("noGroup"), value: Fmt.NO_GROUP_FILTER }]
        : []),
      ...gn.map((n) => ({ count: gc.get(n) ?? 0, label: n, value: n })),
      ...sCurs.map((c) => ({
        count: sCnt.get(c) ?? 0,
        label: c,
        value: BC.buildStatusFilterValue(c),
      })),
    ];
    return opts.sort(
      (a, b) =>
        +(a.value === Fmt.NO_GROUP_FILTER) -
          +(b.value === Fmt.NO_GROUP_FILTER) ||
        b.count - a.count ||
        a.label.localeCompare(b.label),
    );
  }, [grps, sCnt, sCurs, t]);
  const visibleContacts = useMemo(() => {
    const col = new Intl.Collator(lang, SORT_COLLATOR);
    const parts = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const sCur = g ? parseS(g) : null;
    const [pinned, conversations, others]: DisplayContact[][] = [[], [], []];
    for (const it of items) {
      if (Fmt.isDeletedContact(it.contact)) continue;
      const inG =
        !g ||
        (g === Fmt.NO_GROUP_FILTER
          ? !it.gs.length
          : (sCur ? it.curs : it.gs).includes(sCur ?? g));
      if (!inG || (parts.length && !parts.every((p) => it.hay.includes(p))))
        continue;
      if (pinId && it.idKey === pinId) pinned.push(it.contact);
      else if (it.idKey && lastMsg.has(it.idKey))
        conversations.push(it.contact);
      else others.push(it.contact);
    }
    const sort =
      (tOf: (c: DisplayContact) => number) =>
      (a: DisplayContact, b: DisplayContact) =>
        (unread.get(b.id ?? "") ?? 0) - (unread.get(a.id ?? "") ?? 0) ||
        tOf(b) - tOf(a) ||
        col.compare(a.name ?? "", b.name ?? "");
    conversations.sort(
      sort((c) => (lastMsg.get(c.id ?? "")?.createdAtSec ?? 0) || 0),
    );
    others.sort(sort((c) => (c.createdAt ? Date.parse(c.createdAt) : 0)));
    return { conversations, others, pinned };
  }, [g, items, lang, lastMsg, pinId, search, unread]);
  const showGroupFilter =
    onContactsTab &&
    (grps.groupNames.length + sCurs.length > 0 || grps.ungroupedCount > 0);
  return { contactFilterOptions, showGroupFilter, visibleContacts };
};
type Found = { c: Cand | null; q: string; done: boolean };
export const isContactsSearchExact = (s: string): boolean =>
  isExact(Fmt.normalizeContactSearchQuery(s));
export const useContactsSearchPeer = (search: string) => {
  const [cs, own] = [useContacts(), useV(SS.currentNpubAtom)];
  const resolveRef = H.useLatest(useCands(cs, own).resolveExactContact);
  const q = Fmt.normalizeContactSearchQuery(search);
  const active = isExact(q);
  const [f, setF] = useState<Found | null>(null);
  useEffect(() => {
    if (!active) return;
    let dead = false;
    const set = (c: Found["c"], done: boolean) => !dead && setF({ c, q, done });
    const id = setTimeout(() => {
      set(null, false);
      void resolveRef
        .current(q, (c) => set(c, false))
        .then((r) => set(r.kind === "resolved" ? r.contact : null, true));
    }, 600);
    return () => ((dead = true), clearTimeout(id));
  }, [active, q, resolveRef]);
  if (!active) return { candidate: null, searching: false };
  return f?.q === q
    ? { candidate: f.c, searching: !f.done }
    : { candidate: null, searching: true };
};
const runDedupe = async (
  reg: Reg,
  repo: ReturnType<typeof H.useContactsRepository>,
  msgs: ReturnType<typeof Messa.useMessagesCommands>,
  toast: ReturnType<typeof H.usePushToast>,
  t: Translate,
) => {
  const list = reg.get(CF.contactsAtom);
  const byNpub = new Map<string, (typeof list)[number][]>();
  for (const c of list) {
    const k = lo(c.npub);
    if (k) byNpub.set(k, [...(byNpub.get(k) ?? []), c]);
  }
  const dups = [...byNpub.values()].filter((g) => g.length > 1);
  if (!dups.length) return toast(t("dedupeContactsNone"));
  const sc = (c: (typeof list)[number]) => KS4.filter((k) => lo(c[k])).length;
  let [removed, moved] = [0, 0];
  for (const g of dups) {
    const keep = g.reduce((b, c) => {
      const d = sc(c) - sc(b);
      return d > 0 ||
        (d === 0 && Number(c.createdAt ?? 0) > Number(b.createdAt ?? 0))
        ? c
        : b;
    });
    const ord = [keep, ...g];
    const [name, npub, lnAddress, groupName] = KS4.map(
      (k) => ord.find((c) => lo(c[k]))?.[k] ?? null,
    );
    const gs = Fmt.normalizeContactGroups(g.flatMap(Fmt.getContactGroups));
    const groupNamesJson = gs.length ? ser(gs) : null;
    const merged = { name, npub, lnAddress, groupName };
    if (
      KS4.some((k) => (keep[k] ?? null) !== merged[k]) ||
      (keep.groupNamesJson ?? "") !== (groupNamesJson ?? "")
    ) {
      const r = await runWrite(
        repo.update(
          keep.id,
          BC.toContactTextFields({ ...merged, groupNamesJson }),
        ),
      );
      if (!r.ok) throw new Error(r.error);
    }
    for (const c of g) {
      if (c.id === keep.id) continue;
      if (msgs) moved += await msgs.reassignContactMessages(c.id, keep.id);
      if ((await runWrite(repo.remove(c.id))).ok) removed += 1;
    }
  }
  const v: Record<string, number> = { groups: dups.length, removed, moved };
  toast(
    t("dedupeContactsResult").replace(/\{(\w+)\}/g, (_, k: string) =>
      String(v[k] ?? ""),
    ),
  );
};
export const useDedupeContacts = () => {
  const { reg, t, toast } = H.useUi();
  const [repo, msgs] = [H.useContactsRepository(), Messa.useMessagesCommands()];
  const dedupeContacts = async () => {
    if (reg.get(CF.dedupeContactsBusyAtom)) return;
    reg.set(CF.dedupeContactsBusyAtom, true);
    try {
      await runDedupe(reg, repo, msgs, toast, t);
    } catch (error) {
      log("contacts.dedupeFailed", "Contact dedupe failed", { error });
      toast(t("dedupeContactsFailed"));
    } finally {
      reg.set(CF.dedupeContactsBusyAtom, false);
    }
  };
  return {
    dedupeContacts,
    dedupeContactsIsBusy: useV(CF.dedupeContactsBusyAtom),
  };
};
export const useLinkyContact = () => {
  const cs = useContactSummaries();
  const save = useSaveNpubContact();
  const { t } = H.useTranslation();
  const hit = useMemo(
    () =>
      [...cs.values()].find((c) => BC.isLinkyContact(c) && !c.deleted) ?? null,
    [cs],
  );
  const contact: ContactSummary = hit ?? {
    deleted: false,
    id: "",
    lnAddress: null,
    name: t("appTitle"),
    npub: Fmt.FEEDBACK_CONTACT_NPUB,
  };
  return {
    contact,
    ensure: (): Cid | null =>
      hit
        ? Sync.ContactId.orThrow(hit.id)
        : (save(Fmt.FEEDBACK_CONTACT_NPUB)?.contact.id ?? null),
    saved: hit !== null,
  };
};
export interface MessageContactsGroupAssignment {
  readonly messageId: string;
  readonly contactCount: number;
  readonly groupNames: ReadonlyArray<string>;
  readonly onAssign: (group: string) => void;
  readonly onDismiss: () => void;
}
export const useNpubMessageContacts = () => {
  const { reg, setStatus: st, t } = H.useUi();
  const [repo, save] = [H.useContactsRepository(), useSaveNpubContact()];
  const pending = useV(CF.pendingContactsGroupAssignmentAtom);
  const { groupNames } = useV(CF.contactGroupsAtom);
  const addNpubMessageContacts = (
    raws: readonly string[],
    messageId: string,
  ) => {
    const cs = reg.get(CF.contactsAtom).filter((c) => !Fmt.isDeletedContact(c));
    const known = new Set(
      [
        ...cs.map((c) => normNpub(c.npub)),
        normNpub(reg.get(SS.currentNpubAtom)),
      ].filter((v) => v !== null),
    );
    const ids: Cid[] = [];
    for (const raw of raws) {
      const npub = normNpub(raw);
      if (!npub || known.has(npub)) continue;
      known.add(npub);
      const saved = save(npub);
      if (!saved) return;
      if (saved.created || saved.restored) ids.push(saved.contact.id);
    }
    if (!ids.length) return;
    reg.set(CF.pendingContactsGroupAssignmentAtom, {
      messageId,
      savedContactIds: ids,
    });
    st(t("contactsSaved").replace("{count}", String(ids.length)));
  };
  const assign = async (rawGroup: string) => {
    const p = reg.get(CF.pendingContactsGroupAssignmentAtom);
    if (!p) return;
    const gs = Fmt.normalizeContactGroups([rawGroup]);
    const [groupName, groupNamesJson] = [gs[0] ?? "", ser(gs)];
    if (!groupName) return;
    if (
      groupName.length > 1000 ||
      !groupNamesJson ||
      groupNamesJson.length > 1000
    )
      return st(`${t("errorPrefix")}: ${t("group")}`);
    for (const id of p.savedContactIds) {
      const r = await runWrite(repo.update(id, { groupName, groupNamesJson }));
      if (!r.ok) return st(`${t("errorPrefix")}: ${r.error}`);
    }
    reg.set(CF.pendingContactsGroupAssignmentAtom, null);
    const { savedContactIds: ids, messageId } = p;
    const sum = `${ids.length} contacts from a chat message added to group "${groupName}"`;
    log(
      "contacts.addToGroup",
      sum,
      { contactIds: ids, group: groupName, messageId },
      { contact: ids, message: messageId },
    );
    st(
      t("contactsAddedToGroup")
        .replace("{count}", String(ids.length))
        .replace("{group}", gs.join(", ")),
    );
  };
  const contactsGroupAssignment: MessageContactsGroupAssignment | null =
    pending && {
      messageId: pending.messageId,
      contactCount: pending.savedContactIds.length,
      groupNames,
      onAssign: (g) => void assign(g),
      onDismiss: () => reg.set(CF.pendingContactsGroupAssignmentAtom, null),
    };
  return { addNpubMessageContacts, contactsGroupAssignment };
};
export interface SharedProfileLinkSource {
  readonly readPending: () => string | null;
  readonly savePending: (npub: string) => void;
  readonly clearPending: () => void;
  readonly subscribe: (accept: (npub: string) => void) => () => void;
}
export const useSharedProfileLink = (p: {
  accountHydrated: boolean;
  contacts: readonly { id: Cid }[];
  contactsRepository: {
    all: Effect.Effect<readonly { id: Cid; npub: string | null }[]>;
  };
  currentNpub: string | null;
  openChat: (id: Cid) => void;
  openProfile: () => void;
  saveNpubContact: ReturnType<typeof useSaveNpubContact>;
  setChatDraftOf: (chatId: Cid, draft: string) => void;
  source: SharedProfileLinkSource;
  t: Translate;
}) => {
  const openRef = useRef<Cid | null>(null);
  const ref = H.useLatest(p);
  const openNpub = H.useLatest((npub: string) => {
    const x = ref.current;
    x.source.clearPending();
    if (npub === normNpub(x.currentNpub)) return x.openProfile();
    void Effect.runPromise(x.contactsRepository.all).then((stored) => {
      const hit = stored.find((c) => normNpub(c.npub) === npub);
      const saved = hit
        ? { contact: hit, created: false, restored: false, npub }
        : x.saveNpubContact(npub);
      if (!saved) return;
      const [id, created] = [saved.contact.id, saved.created];
      if (created) x.setChatDraftOf(id, x.t("sharedProfileGreeting"));
      const sum = created
        ? "Opened a shared profile link and saved the contact"
        : "Opened a shared profile link of an existing contact";
      log(
        "contacts.sharedProfileOpened",
        sum,
        { npub: saved.npub, created },
        { contact: id },
      );
      if (ref.current.contacts.some((c) => c.id === id))
        ref.current.openChat(id);
      else openRef.current = id;
    });
  });
  useEffect(() => {
    const s = p.source;
    return s.subscribe((n) =>
      ref.current.accountHydrated ? openNpub.current(n) : s.savePending(n),
    );
  }, [openNpub, p.source, ref]);
  useEffect(() => {
    const pend = p.accountHydrated ? ref.current.source.readPending() : null;
    if (pend) openNpub.current(pend);
  }, [openNpub, p.accountHydrated, ref]);
  useEffect(() => {
    const id = openRef.current;
    if (id && p.contacts.some((c) => c.id === id)) {
      openRef.current = null;
      ref.current.openChat(id);
    }
  }, [p.contacts, ref]);
};
const cache = new Map<string, Promise<string | null>>();
const verify = (nip05: string, npub: string, proxyOrigin: string | null) => {
  const k = `${nip05.toLowerCase()} ${npub} ${proxyOrigin}`;
  const hit = cache.get(k);
  if (hit) return hit;
  if (cache.size >= 200) cache.clear();
  const p = Fmt.resolveVerifiedNip05Identifier(nip05, npub, {
    signal: AbortSignal.timeout(5000),
    proxyOrigin,
  }).catch(() => null);
  return (cache.set(k, p), p);
};
export const useVerifiedNip05 = (
  npub: string | null,
  nip05: string | null | undefined,
): string | null => {
  const proxy = useV(SS.platformAtom).config.lnurlProxyOrigin;
  const tr = trim(nip05);
  const claim = Fmt.isNpubDefaultNip05(tr) ? "" : tr;
  const [v, setV] = useState<{ id: string | null; k: string } | null>(null);
  const k = `${claim} ${npub ?? ""}`;
  useEffect(() => {
    if (!npub || !claim) return;
    let dead = false;
    void verify(claim, npub, proxy).then((id) => !dead && setV({ id, k }));
    return () => void (dead = true);
  }, [claim, k, npub, proxy]);
  return v?.k === k ? v.id : null;
};
type OffersOf = (now: number) => {
  contactIds: ReadonlySet<string>;
  nextExpiryAtSec: number | null;
};
export const useVisibleContactSections = (
  offersOf: OffersOf,
  v: { conversations: Row[]; others: Row[]; pinned: Row[] },
) => {
  const [now, setNow] = useState(Fmt.nowSeconds);
  const { contactIds: ids, nextExpiryAtSec: next } = useMemo(
    () => offersOf(now),
    [offersOf, now],
  );
  useEffect(() => {
    if (next === null) return;
    const id = setTimeout(
      () => setNow(Fmt.nowSeconds()),
      Math.max(0, next * 1_000 - Date.now() + 25),
    );
    return () => clearTimeout(id);
  }, [next]);
  return useMemo(() => {
    const isP = (c: Row) => c.isUnknownContact !== true && ids.has(trim(c.id));
    const all = [...v.pinned, ...v.conversations, ...v.others];
    return {
      conversations: v.conversations.filter((c) => !isP(c)),
      others: v.others.filter((c) => !isP(c)),
      pinned: v.pinned.filter((c) => !isP(c)),
      proxyPayments: all.filter(isP),
    };
  }, [ids, v]);
};
const [GUIDE, TARGET] = [
  G.contactsGuideAtom,
  G.contactsGuideTargetContactIdAtom,
];
export const useStartContactsGuide = () => {
  const r = H.useRegistry();
  return (task: Fmt.ContactsGuideKey, doneAtStart = false) => (
    r.set(TARGET, null),
    r.set(GUIDE, { doneAtStart, task, step: 0 })
  );
};
export const useStopContactsGuide = () => {
  const r = H.useRegistry();
  return useCallback(() => (r.set(TARGET, null), r.set(GUIDE, null)), [r]);
};
export const useContactsGuideOverlay = () => {
  const [g, set] = LR.useAtom(GUIDE);
  const [highlightRect, stop] = [
    useV(G.contactsGuideHighlightRectAtom),
    useStopContactsGuide(),
  ];
  const back = () => set((p) => p && { ...p, step: Math.max(p.step - 1, 0) });
  const next = () =>
    set((p) => {
      if (!p) return p;
      const max = Math.max(BC.CONTACTS_GUIDE_STEPS[p.task].length - 1, 0);
      return p.step >= max ? null : { ...p, step: p.step + 1 };
    });
  return {
    activeStep: BC.activeContactsGuideStep(g),
    back,
    highlightRect,
    next,
    stop,
  };
};
interface OnboardingBeacon {
  readonly enabled: boolean;
  readonly supported: boolean;
}
interface Flags {
  cashuBalance: number;
  contactsCount: number;
  contactsOnboardingHasBackedUpKeys: boolean;
  contactsOnboardingHasPaid: boolean;
  contactsOnboardingHasSentMessage: boolean;
  t: Translate;
}
type Extras = ReturnType<typeof useContactsOnboardingExtras>;
type TaskRow = readonly [
  Fmt.ContactsGuideKey,
  Parameters<Translate>[0],
  boolean,
];
export const useContactsOnboardingExtras = (b: OnboardingBeacon) => {
  const [e, s] = [b.enabled, b.supported];
  const g = useV(CF.hasContactGroupsAtom);
  const n = useV(CF.hasLinkyNameAtom);
  const l = useV(CF.hasListingsAtom);
  const p = useV(CF.hasProxyPaymentSetupAtom);
  const u = useV(CF.contactsOnboardingHasSupportedAtom);
  return useMemo(
    () => ({
      beaconEnabled: e,
      beaconSupported: s,
      hasContactGroups: g,
      hasLinkyName: n,
      hasListings: l,
      hasProxyPaymentSetup: p,
      hasSupportedLinky: u,
    }),
    [e, s, g, n, l, p, u],
  );
};
export const contactsOnboardingTasksOf = (i: Extras & Flags) => {
  const rows: TaskRow[] = [
    ["add_contact", "contactsOnboardingTaskAddContact", i.contactsCount > 0],
    [
      "message",
      "contactsOnboardingTaskMessage",
      i.contactsOnboardingHasSentMessage,
    ],
    ["topup", "contactsOnboardingTaskTopup", i.cashuBalance > 0],
    [
      "backup_keys",
      "contactsOnboardingTaskBackupKeys",
      i.contactsOnboardingHasBackedUpKeys,
    ],
    ["pay", "contactsOnboardingTaskPay", i.contactsOnboardingHasPaid],
    ["linky_name", "contactsOnboardingTaskLinkyName", i.hasLinkyName],
    ["groups", "contactsOnboardingTaskGroups", i.hasContactGroups],
    [
      "proxy_payment",
      "contactsOnboardingTaskProxyPayment",
      i.hasProxyPaymentSetup,
    ],
    ["listings", "contactsOnboardingTaskListings", i.hasListings],
    ["support", "contactsOnboardingTaskSupport", i.hasSupportedLinky],
  ];
  if (i.beaconSupported)
    rows.splice(9, 0, [
      "beacon",
      "contactsOnboardingTaskBeacon",
      i.beaconEnabled,
    ]);
  const tasks = rows.map(([key, id, done]) => ({ key, label: i.t(id), done }));
  const [done, total] = [tasks.filter((x) => x.done).length, tasks.length];
  return {
    tasks,
    done,
    total,
    percent: total ? Math.round((done / total) * 100) : 0,
  };
};
export const usePersistContactsOnboardingDismissed = () => {
  const [r, run] = [H.useSettingsRepository(), H.useExclusiveRun()];
  return useCallback(() => {
    const [k, d] = ["onboardingTutorial", "dismissed"] as const;
    const ef = Effect.flatMap(r.get(k), (v) =>
      v === d ? Effect.void : r.set(k, d),
    );
    void run(() => runWrite(ef).then(() => {}));
  }, [r, run]);
};
export const useContactsOnboardingProgress = (
  p: Flags & {
    beacon: OnboardingBeacon;
    contactsOnboardingDismissedSynced: boolean;
    persistContactsOnboardingDismissed: () => void;
    routeKind: string;
    stopContactsGuide: () => void;
  },
): void => {
  const [off, setOff] = LR.useAtom(G.contactsOnboardingDismissedAtom);
  const [cel, setCel] = LR.useAtom(G.contactsOnboardingCelebratingAtom);
  const tasks = contactsOnboardingTasksOf({
    ...useContactsOnboardingExtras(p.beacon),
    ...p,
  });
  const {
    contactsOnboardingDismissedSynced: synced,
    persistContactsOnboardingDismissed: persist,
    stopContactsGuide: stop,
  } = p;
  useEffect(
    () => (synced ? (setOff(true), stop()) : undefined),
    [synced, stop, setOff],
  );
  useEffect(() => (off ? persist() : undefined), [off, persist]);
  const allDone = tasks.total > 0 && tasks.done === tasks.total;
  useEffect(() => {
    if (off || p.routeKind !== "contacts" || cel || !allDone) return;
    setCel(true);
    stop();
    const id = setTimeout(
      () => (setOff(true), persist(), stop(), setCel(false)),
      1400,
    );
    return () => clearTimeout(id);
  }, [allDone, cel, off, p.routeKind, persist, setCel, setOff, stop]);
};
export type UseBeacon = Pick<
  BC.BeaconSnapshot,
  "enabled" | "trade" | "permission" | "status" | "introSeen" | "keyCount"
> & {
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly setTrade: BC.BeaconStore["setBeaconTrade"];
  readonly requestPermissions: () => void;
  readonly markIntroSeen: BC.BeaconStore["markBeaconIntroSeen"];
};
export const makeBeaconHooks = (s: BC.BeaconStore) => {
  const useS = <A>(f: (x: BC.BeaconSnapshot) => A) =>
    useSyncExternalStore(s.subscribeBeacon, () => f(s.getBeaconSnapshot()));
  const useBeaconSupport = () => useS((x) => x.permission) !== "unsupported";
  const setEnabled = async (on: boolean) => {
    s.setBeaconEnabled(on);
    if (on && s.getBeaconSnapshot().permission !== "granted")
      await s.requestBeaconPermissions();
  };
  const requestPermissions = () => void s.requestBeaconPermissions();
  const useBeacon = (): UseBeacon => ({
    ...useSyncExternalStore(s.subscribeBeacon, s.getBeaconSnapshot),
    setEnabled,
    setTrade: s.setBeaconTrade,
    requestPermissions,
    markIntroSeen: s.markBeaconIntroSeen,
  });
  return {
    useBeaconSupport,
    useBeacon,
    useOnboardingBeacon: () => ({
      enabled: useBeacon().enabled,
      supported: useBeaconSupport(),
    }),
    useNearbyContacts: () => useS((x) => x.nearbyContacts),
    useNearbyContact: (pk: L.Pubkey | null) =>
      useS((x) => x.nearbyContacts.find((c) => c.pubkey === pk)?.state ?? null),
    useNearbyIdentities: () => useS((x) => x.nearbyIdentities),
    useIdentityScan: () => {
      const ok = useS((x) => x.supported && x.permission === "granted");
      useEffect(() => {
        if (!ok) return;
        s.startIdentityScan();
        return () => (s.stopIdentityScan(), s.clearBeaconIdentities());
      }, [ok]);
    },
  };
};
export interface BeaconKeyTableSource {
  readonly contacts: ReadonlyArray<BC.BeaconContact>;
  readonly secretKey: L.NostrSecretKey;
}
type KeepOpt = { readonly keepRunningOnUnmount?: boolean };
const OFF = { supported: false, peers: BC.NO_BEACON_PEERS, ownPubkey: null };
export const useBeaconKeyTable = (
  s: BC.BeaconStore,
  { contacts: cs, secretKey: sk }: BeaconKeyTableSource,
  o?: KeepOpt,
) => {
  const [m, c, { kv }] = [
    H.useMessageRows(),
    H.useConversationRows(),
    useV(SS.platformAtom),
  ];
  const k = o?.keepRunningOnUnmount ?? false;
  useEffect(() => {
    const t = setTimeout(
      () => s.setBeaconKeyTable(BC.beaconKeyTableFor(kv, sk, cs, c, m)),
      500,
    );
    return () => clearTimeout(t);
  }, [cs, c, kv, m, sk, s]);
  useEffect(() => (k ? undefined : () => s.setBeaconKeyTable(null)), [k, s]);
};
export const useBeaconController = (
  s: BC.BeaconStore,
  nsec: string,
  openChat: (contactId: Cid) => void,
  o?: KeepOpt,
): BeaconKeyTableSource | null => {
  const id = useMemo(() => L.identityFromNsec(nsec), [nsec]);
  const snap = useSyncExternalStore(s.subscribeBeacon, s.getBeaconSnapshot);
  const ok = snap.permission !== "unsupported";
  const [rows, bl] = [H.useContactRows(), useV(CF.blockListAtom)];
  const own = id?.pubkey ?? null;
  const cs = useMemo(
    () => BC.beaconContactsFrom(rows, bl, own),
    [bl, own, rows],
  );
  const trade = BC.beaconTradeOfCashIntent(useCashIntent().cashIntent);
  const k = o?.keepRunningOnUnmount ?? false;
  useEffect(
    () =>
      void (s.getBeaconSnapshot().trade !== trade && s.setBeaconTrade(trade)),
    [trade, s],
  );
  useEffect(() => {
    const peers = {
      contactIdByPubkey: new Map(cs.map((x) => [x.pubkey, x.id])),
      hidden: new Set(own ? [...bl, own] : bl),
    };
    s.setBeaconPeers({ supported: ok, peers, ownPubkey: own });
  }, [bl, cs, own, s, ok]);
  useEffect(() => (k ? undefined : () => s.setBeaconPeers(OFF)), [k, s]);
  useEffect(() => {
    const pk = snap.pendingOpen?.pubkey;
    const hit = pk && cs.find((x) => x.pubkey === pk);
    if (hit && s.takeBeaconPendingOpen()) openChat(hit.id);
  }, [cs, openChat, snap.pendingOpen, s]);
  const sk = ok && snap.enabled ? id?.secretKey : null;
  return useMemo(() => (sk ? { contacts: cs, secretKey: sk } : null), [cs, sk]);
};
