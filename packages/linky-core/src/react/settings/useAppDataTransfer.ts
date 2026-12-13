import * as linkshu from "@linky-fit/linkshu";
import * as ls from "@linky-fit/linksync";
import { Option, Schema, Struct } from "effect";
import { useMemo } from "react";
import type { Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import * as cs from "../../lib/cashuTokenState";
import { toContactTextFields as toCF } from "../../lib/contactFields";
import { runWrite } from "../../lib/storeWrite";
import type { CashuTransferLifecycle as CTL } from "../../state/linkshu/commands";
import type { ContactRowLike } from "../../types/appTypes";
import { JsonValue } from "../../types/json";
import { nowSeconds } from "../../utils/time";
import { asRecord } from "../../utils/validation";
import { useLatest } from "../useLatest";

type ImpC = ContactRowLike & { id: ls.ContactId };
type Picked = { readonly text: () => Promise<string> };
type CF = "name" | "npub" | "lnAddress" | "groupName" | "groupNamesJson";
const decP = Schema.decodeUnknownOption(Schema.Array(linkshu.ImportProofDraft));
const decO = Schema.decodeUnknownOption(linkshu.NewOperation);
const decL = Schema.decodeUnknownOption(linkshu.LegacyTokenRow);
const decJ = Schema.decodeUnknownOption(Schema.fromJsonString(JsonValue));
const tr = (v: unknown) => (typeof v === "string" ? v.trim() : "") || null;
const clean = (v: unknown, m = 1000) =>
  String(v ?? "")
    .trim()
    .slice(0, m) || null;
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const aKey = (n?: string | null, ln?: string | null) =>
  `${(n ?? "").trim()}\n${(ln ?? "").trim().toLowerCase()}`;
const log = (tag: string, summary: string, payload: unknown) =>
  reportAppLog({ tag, summary, payload });
const mapC = (
  c: Partial<Record<CF, unknown>>,
  fn: (v: unknown) => string | null,
) => ({
  name: fn(c.name),
  npub: fn(c.npub),
  lnAddress: fn(c.lnAddress),
  groupName: fn(c.groupName),
  groupNamesJson: fn(c.groupNamesJson),
});
export interface FileExport {
  blob: Blob;
  fileName: string;
  title: string;
}
interface Params<T extends ImpC> {
  cashuOperations: readonly linkshu.StoredOperation[];
  loadCashuProofs: () => Promise<readonly linkshu.StoredProof[]>;
  contacts: readonly T[];
  contactsRepository: Pick<ls.ContactsRepository, "insert" | "update">;
  currentNpub: string | null;
  importCashuLegacyRows: CTL["importLegacyRows"] | null;
  importCashuOperation: CTL["importOperation"] | null;
  importCashuProofs: CTL["importProofs"] | null;
  pushToast: (message: string) => void;
  t: Translate;
  saveFile: (file: FileExport) => Promise<void>;
  isCancelledShareError: (error: unknown) => boolean;
}
const runExport = <T extends ImpC>(p: Params<T>) => {
  const sum = {
    contacts: p.contacts.length,
    operations: p.cashuOperations.length,
  };
  const go = async () => {
    const proofs = await p.loadCashuProofs();
    const now = new Date();
    const data = {
      app: "linky",
      version: 2,
      exportedAt: now.toISOString(),
      contacts: p.contacts.map((c) => mapC(c, tr)),
      cashuProofs: proofs.map((pr) => Struct.omit(pr, ["id", "createdAt"])),
      cashuOperations: p.cashuOperations.map((op) => Struct.omit(op, ["id"])),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "text/plain;charset=utf-8",
    });
    const fileName = `linky-export-${now.toISOString().slice(0, 10)}.txt`;
    await p.saveFile({ blob, fileName, title: p.t("exportData") });
    const pay = { ...sum, proofs: proofs.length, fileName, size: blob.size };
    log("AppDataExported", "App data export handed to the platform", pay);
    p.pushToast(p.t("exportDone"));
  };
  void go().catch((error: unknown) => {
    if (p.isCancelledShareError(error)) return;
    log("AppDataExportFailed", "App data export failed", { ...sum, error });
    p.pushToast(p.t("exportFailed"));
  });
};
const runImport = async <T extends ImpC>(p: Params<T>, file: Picked | null) => {
  if (!file) return;
  const text = await file.text().catch(() => null);
  if (text === null) return p.pushToast(p.t("importFailed"));
  const root = asRecord(Option.getOrNull(decJ(text)));
  if (!root) return p.pushToast(p.t("importInvalid"));
  const [cR, pR, oR, tR] = [
    root.contacts,
    root.cashuProofs,
    root.cashuOperations,
    root.cashuTokens,
  ].map(arr);
  const impP = p.importCashuProofs;
  const impO = p.importCashuOperation;
  const impL = p.importCashuLegacyRows;
  const ready = impP !== null && impO !== null && impL !== null;
  if ((pR.length || oR.length || tR.length) && !ready)
    return p.pushToast(p.t("importWalletNotReady"));
  const byNpub = new Map<string, T>();
  const addrKeys = new Set<string>();
  for (const c of p.contacts) {
    const npub = (c.npub ?? "").trim();
    if (npub) byNpub.set(npub, c);
    else addrKeys.add(aKey(c.name, c.lnAddress));
  }
  const seen = new Set<string>();
  const own = (p.currentNpub ?? "").trim();
  const repo = p.contactsRepository;
  const v: Record<string, number> = {
    added: 0,
    updated: 0,
    proofs: 0,
    operations: 0,
  };
  for (const item of cR) {
    const rec = asRecord(item);
    if (!rec) continue;
    const f = mapC(rec, clean);
    if ((!f.name && !f.npub && !f.lnAddress) || (f.npub && f.npub === own))
      continue;
    const ex = f.npub ? byNpub.get(f.npub) : undefined;
    const k = aKey(f.name, f.lnAddress);
    if (!ex && (f.npub ? seen.has(f.npub) : addrKeys.has(k))) continue;
    const a = toCF(f);
    if (ex) {
      const b = toCF(ex);
      const m = {
        name: a.name ?? b.name,
        npub: a.npub ?? b.npub,
        lnAddress: a.lnAddress ?? b.lnAddress,
        groupName: a.groupName ?? b.groupName,
        groupNamesJson: a.groupNamesJson ?? b.groupNamesJson,
      };
      if ((await runWrite(repo.update(ex.id, m))).ok) v.updated += 1;
    } else {
      const id = ls.createId<"Contact">();
      if (!(await runWrite(repo.insert({ id, ...a }))).ok) continue;
      v.added += 1;
      if (f.npub) seen.add(f.npub);
      else addrKeys.add(k);
    }
  }
  if (ready) {
    for (const item of oR) {
      const d = decO(item);
      if (Option.isSome(d)) {
        await impO(d.value);
        v.operations += 1;
      }
    }
    const drafts = decP(pR);
    if (Option.isSome(drafts) && drafts.value.length)
      v.proofs += await impP(drafts.value);
    const legacy = tR.flatMap((item) => {
      const rec = asRecord(item);
      const tok = String(rec?.token ?? "").trim();
      if (!rec || !tok) return [];
      const state =
        cs.normalizeCashuTokenState(rec.state) ?? cs.CASHU_TOKEN_STATE_ACCEPTED;
      const orig = clean(rec.rawToken, 100000) ?? tok;
      const row = decL({
        id: createCashuTokenId(tok),
        originalTokenText: orig,
        tokenText: tok,
        state,
        error: clean(rec.error),
        createdAt: nowSeconds(),
      });
      return Option.isSome(row) ? [row.value] : [];
    });
    if (legacy.length) v.proofs += (await impL(legacy)).proofs;
  }
  if (!Object.values(v).some(Boolean)) return p.pushToast(p.t("importNothing"));
  p.pushToast(
    p
      .t("importDone")
      .replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? "")),
  );
};
export const useAppDataTransfer = <T extends ImpC>(params: Params<T>) => {
  const ref = useLatest(params);
  return useMemo(
    () => ({
      exportAppData: () => runExport(ref.current),
      handleImportAppDataFilePicked: (f: Picked | null) =>
        runImport(ref.current, f),
    }),
    [ref],
  );
};
