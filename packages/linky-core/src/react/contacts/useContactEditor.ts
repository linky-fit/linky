import * as L from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as Sync from "@linky-fit/linksync";
import { Exit } from "effect";
import type React from "react";
import { useEffect, useMemo, useRef } from "react";
import type { Translate } from "../../i18n/index";
import * as CFld from "../../lib/contactFields";
import * as Prof from "../../lib/contactProfile";
import * as Cache from "../../lib/profileCache";
import { runWrite, type WriteOutcome } from "../../lib/storeWrite";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import * as CF from "../../state/contacts/contactForm";
import { profileCacheAtom } from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import { currentNpubAtom } from "../../state/session/session";
import type * as T from "../../types/appTypes";
import * as Grp from "../../utils/contactGroups";
import { isDeletedContact as isDel } from "../../utils/contactName";
import { getBestNostrName } from "../../utils/formatting";
import * as N5 from "../../utils/nostrNip05";
import { makeNostrRelays } from "../../utils/nostrRelays";
import { normalizeContactSearchQuery as normQ } from "../../utils/profileShareUrl";
import * as H from "../helpers";
import * as Shell from "../shell";
import { useLatest } from "../useLatest";
import { useContactsRepository } from "../useLinksync";
import type { ContactsNavigate as Nav } from "./contactsDestination";
import * as Cands from "./useContactCandidates";
import { useContactSuggestions } from "./useContactSuggestions";
import { normNpub as norm, useContacts } from "./useDisplayContacts";

type Screen = "contactNew" | "contactEdit" | "other";
type Fld = "name" | "lnAddress";
type Cid = Sync.ContactId;
type Row = T.ContactRowLike;
type Patch = { -readonly [K in keyof Sync.ContactPatch]: Sync.ContactPatch[K] };
type Cand = Cands.ContactSearchCandidate;
type Hit = L.ProfileSearchHit;
type Reg = ReturnType<typeof H.useRegistry>;
type Kv = Parameters<typeof Cache.loadCachedProfile>[0];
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
  navigate: Nav;
  selectedContactMetadata: L.ProfileMetadata | null | undefined;
  selectedContact: (Row & { id: Cid }) | null;
  setStatus: (status: string) => void;
  t: Translate;
}
type Ctx = EditorParams &
  ReturnType<typeof Cands.useContactCandidates> & {
    reg: Reg;
    searchProfiles: ReturnType<typeof LR.useLinkstrCommands>["searchProfiles"];
  };
const FORM = CF.contactFormAtom;
const STEP = CF.contactNewStepAtom;
const EMPTY = CF.makeEmptyContactForm;
const text = CFld.toContactText;
const toFlds = CFld.toContactTextFields;
const ser = Grp.serializeContactGroups;
const useV = LR.useAtomValue;
const KS = [
  "name",
  "lnAddress",
  "npub",
  "groupName",
  "groupNamesJson",
] as const;
const isOv = (v: string, pv: string, ci?: boolean) =>
  Boolean(v) && (ci ? v.toLowerCase() !== pv.toLowerCase() : v !== pv);
const cacheOf = (kv: Kv, n: string | null) =>
  n ? Cache.loadCachedProfile(kv, n)?.metadata : undefined;
const patchF = (r: Reg, u: Partial<CF.ContactFormDraft>) =>
  r.update(FORM, (c) => ({ ...c, ...u }));
const clearF = (r: Reg, form?: T.ContactFormState) =>
  patchF(r, { editingId: null, initial: null, ...(form && { form }) });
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
  if (npub && npub === norm(x.currentNpub))
    return (
      x.setStatus(x.t("contactIsYou")),
      x.navigate({ kind: "profile" }),
      true
    );
  const dup = npub
    ? x.contacts.find((c) => c.id !== editId && norm(c.npub) === npub)
    : undefined;
  if (!dup?.id) return false;
  const id = Sync.ContactId.orThrow(dup.id);
  if (!editId && isDel(dup)) {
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
    const dup = out.some((k) => k.npub === c.npub);
    if (!dup && (!ver || c.nip05.toLowerCase() !== ver)) out.push(c);
  }
  return out;
};
const saveContact = async (x: Ctx) => {
  const d = x.reg.get(FORM);
  if (d.saving) return;
  const { kv, config: cfg } = x.reg.get(platformAtom);
  const f = d.form;
  const [name, raw] = [f.name.trim(), f.npub.trim()];
  let lnAddress = f.lnAddress.trim();
  if (!name && !raw && !lnAddress) return x.setStatus(x.t("fillAtLeastOne"));
  patchF(x.reg, { saving: true });
  try {
    let npub = raw ? (norm(raw) ?? raw) : "";
    if (raw) {
      const r = await N5.resolveNip05Input(raw, {
        proxyOrigin: cfg.lnurlProxyOrigin,
      });
      if (r.kind === "resolved") {
        npub = r.npub;
        if (!lnAddress && r.identifier.domain === N5.DEFAULT_NIP05_DOMAIN)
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
    const groupName = f.groups[0] ?? "";
    const groupNamesJson = f.groups.length ? ser(f.groups) : null;
    const p = toFlds({ name, npub, lnAddress, groupName, groupNamesJson });
    const [cached, sel] = [cacheOf(kv, npub), x.selectedContact];
    const pub =
      id && sel && npub && norm(sel.npub) === npub
        ? Prof.resolveContactProfile(sel, cached)
        : Prof.getContactPublicProfile(npub, cached);
    const nOv = isOv(name, pub.name);
    const lOv = isOv(lnAddress, pub.lnAddress, true);
    if (!id) {
      const [n, l] = [
        p.name ?? text(pub.name),
        p.lnAddress ?? text(pub.lnAddress),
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
      const g0 = i.groups[0] ?? "";
      const gJ = i.groups.length ? ser(i.groups) : "";
      const prev = {
        name: i.name,
        lnAddress: i.lnAddress,
        npub: i.npub,
        groupName: g0,
        groupNamesJson: gJ,
      };
      for (const k of KS) if ((prev[k] || "") !== (p[k] ?? "")) out[k] = p[k];
      if (out.npub !== undefined) {
        if (!name && !sel?.nameSetByUser) out.name = null;
        if (!lnAddress && !sel?.lnAddressSetByUser) out.lnAddress = null;
      }
    }
    if (out.name !== undefined) {
      out.nameSetByUser = nOv || null;
      if (!nOv) out.name = text(pub.name);
    }
    if (out.lnAddress !== undefined) {
      out.lnAddressSetByUser = lOv || null;
      if (!lOv) out.lnAddress = text(pub.lnAddress);
    }
    if (Object.keys(out).length) {
      const res = await runWrite(x.contactsRepository.update(id, out));
      if (!res.ok) return err(x, res.error);
    }
    x.setStatus(x.t("contactUpdated"));
    if (x.screen === "contactEdit") x.navigate({ kind: "contact", id });
    else goContacts(x);
  } finally {
    patchF(x.reg, { saving: false });
  }
};
const searchContacts = async (
  x: Ctx,
  q?: string,
  onProg?: (r: Res) => void,
): Promise<Res> => {
  const { kv, config: cfg } = x.reg.get(platformAtom);
  const raw =
    x.screen === "contactNew" ? normQ(q ?? x.reg.get(FORM).form.npub) : "";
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
    Cache.saveCachedProfile(kv, n, h.metadata, h.updatedAt);
    return x.toSearchCandidate(n, h.metadata, raw, fb);
  };
  const relay = async () => {
    if (/^npub1/i.test(norm(raw) ?? "")) return;
    const { searchRelays } = makeNostrRelays(cfg.nostrRelays);
    const preferredDomains = [N5.DEFAULT_NIP05_DOMAIN];
    const onHits = (hs: readonly Hit[]) => ((hits = hs.map(toC)), prog());
    const options = { limit: 6, searchRelays, preferredDomains, onHits };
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
  const npub = norm(c.npub);
  const pNpub = npub ? text(npub) : null;
  if (!npub || !pNpub) return x.setStatus(x.t("contactIdentifierInvalid"));
  if (await checkDup(x, npub, null)) return;
  const [name, ln] = [text(c.name), text(c.lnAddress)];
  const row = {
    npub: pNpub,
    ...(name && { name }),
    ...(ln && { lnAddress: ln }),
  };
  await withSaving(x.reg, () => insertNew(x, row));
};
const resetField = (x: Ctx, f: Fld) => {
  const d = x.reg.get(FORM);
  const id = d.editingId;
  if (x.screen !== "contactEdit" || !id) return;
  const npub = norm(d.form.npub);
  const m = cacheOf(x.reg.get(platformAtom).kv, npub) ?? null;
  const ln = Prof.getContactPublicProfile(npub, m).lnAddress;
  const up: Patch =
    f === "name"
      ? { name: text(m ? getBestNostrName(m) : null), nameSetByUser: null }
      : { lnAddress: text(ln), lnAddressSetByUser: null };
  void runWrite(x.contactsRepository.update(id, up));
  x.reg.update(FORM, (c) => ({
    ...c,
    form: { ...c.form, [f]: "" },
    initial: c.initial?.id === id ? { ...c.initial, [f]: "" } : c.initial,
  }));
};
const formKey = (s: T.ContactFormState) =>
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
  readonly navigate: Nav;
}): EditorParams => {
  const { kv } = useV(platformAtom);
  const contacts = useContacts();
  const sel = sid ? (contacts.find((c) => c.id === sid) ?? null) : null;
  const metas = useV(profileCacheAtom, (c) => c.metadataByNpub);
  const npub = norm(sel?.npub);
  const meta = useMemo(() => {
    if (!npub) return undefined;
    return Object.hasOwn(metas, npub) ? metas[npub] : cacheOf(kv, npub);
  }, [kv, metas, npub]);
  const { restoreContact } = LR.useAtomSuspense(contactsCommandsAtom).value;
  return {
    contacts,
    contactsRepository: useContactsRepository(),
    currentNpub: useV(currentNpubAtom),
    navigate,
    restoreContact,
    screen,
    selectedContact: sel,
    selectedContactMetadata: meta,
    setStatus: Shell.useSetStatus(),
    t: Shell.useTranslation().t,
  };
};
export const useContactEditorWatchers = (p: EditorParams) => {
  const reg = H.useRegistry();
  const pre = useV(CF.contactNewPrefillAtom);
  const prevRef = useRef<Screen | null>(null);
  const seedRef = useRef<Cid | null>(null);
  const readSaved = H.useReadNavIntent("openSavedContactNpub");
  const setSaved = H.useSetNavIntent("openSavedContactNpub");
  const { screen, selectedContact: sel, selectedContactMetadata: meta } = p;
  const npubs = p.contacts.filter((c) => !isDel(c)).map((c) => norm(c.npub));
  const known = [
    ...new Set([...npubs, norm(p.currentNpub)].filter((v) => v !== null)),
  ].sort();
  useContactSuggestions(screen === "contactNew", known.join("\n"));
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
    const r = Prof.resolveContactProfile(sel, meta);
    const groups = Grp.getContactGroups(sel);
    const [name, npub, lnAddress] = [
      r.localName,
      sel.npub ?? "",
      r.localLnAddress,
    ];
    const form = { name, npub, lnAddress, groups };
    patchF(reg, { editingId: sel.id, initial: { id: sel.id, ...form }, form });
  }, [meta, pre, reg, screen, sel]);
  useEffect(() => {
    const t = norm(readSaved());
    const hit = t ? p.contacts.find((c) => norm(c.npub) === t) : undefined;
    if (!hit?.id) return;
    setSaved(null);
    p.navigate({ kind: "contact", id: Sync.ContactId.orThrow(hit.id) });
  }, [p, readSaved, setSaved]);
};
export const useContactEditor = (p: EditorParams) => {
  const reg = H.useRegistry();
  const { kv } = useV(platformAtom);
  const d = useV(FORM);
  const contactSuggestions = useV(CF.contactSuggestionsAtom);
  const [contactNewStep, setContactNewStep] = LR.useAtom(STEP);
  const { searchProfiles } = LR.useLinkstrCommands();
  const cands = Cands.useContactCandidates(p.contacts, p.currentNpub);
  const ref = useLatest<Ctx>({ ...p, ...cands, reg, searchProfiles });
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
      setForm: (a: React.SetStateAction<T.ContactFormState>) =>
        reg.update(FORM, (c) => ({
          ...c,
          form: typeof a === "function" ? a(c.form) : a,
        })),
    }),
    [ref, reg],
  );
  const [sel, meta] = [p.selectedContact, p.selectedContactMetadata];
  const selectedContactPublicProfile = useMemo(() => {
    const npub = norm(d.form.npub);
    if (!npub) return { lnAddress: "", name: "" };
    if (sel && norm(sel.npub) === npub) {
      const { lnAddress, name } = Prof.resolveContactProfile(sel, meta);
      return { lnAddress, name };
    }
    return Prof.getContactPublicProfile(npub, cacheOf(kv, npub));
  }, [d.form.npub, kv, meta, sel]);
  const { editingId, initial: i, form: f } = d;
  const any = Boolean(f.name.trim() || f.npub.trim() || f.lnAddress.trim());
  const dirty = i?.id === editingId && formKey(f) !== formKey(i);
  const savable = Boolean(
    editingId && p.screen === "contactEdit" && any && dirty,
  );
  return {
    ...actions,
    contactEditsSavable: savable,
    contactNewStep,
    contactSuggestions,
    editingId,
    form: f,
    isSavingContact: d.saving,
    selectedContactPublicProfile,
    setContactNewStep,
  };
};
