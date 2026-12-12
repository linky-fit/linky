import { createId, TransactionId } from "@linky-fit/domain";
import * as ID from "@linky-fit/identity";
import * as LS from "@linky-fit/linkshu";
import * as LN from "@linky-fit/linkstr";
import * as SY from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Effect, Layer, Option, Result, Schema as S } from "effect";
import { nowSeconds } from "./utils/time";

const { fail, succeed: ok, isSuccess: isOk } = Result;
const dec = <A>(schema: S.Decoder<A, never>, v: unknown) =>
  Option.getOrNull(S.decodeUnknownOption(schema)(v));
const opt = S.optionalKey;
const optK = <K extends string, V>(k: K, v: V | null) =>
  v === null ? {} : { [k]: v };
const run = Effect.runPromise;
const startOfDaySec = (sec: number) =>
  new Date(sec * 1000).setHours(0, 0, 0, 0) / 1000;

export const CzkAmount = S.Natural.pipe(S.brand("CzkAmount"));
export type CzkAmount = typeof CzkAmount.Type;
export const Sats = S.Natural.pipe(S.brand("Sats"));
export type Sats = typeof Sats.Type;
export const czkToSats = (a: CzkAmount, rate: number): Sats => {
  const h = BigInt(Math.round(rate * 100));
  return Sats.make(Number((BigInt(a) * 100_000_000n + h - 1n) / h));
};
export const satsToCzk = (sats: number, rate: number): CzkAmount =>
  CzkAmount.make(Math.round((sats * rate * 100) / 1e8));
export const minimumCzkFor = (sats: number, rate: number): CzkAmount =>
  CzkAmount.make(Math.floor(((sats - 1) * rate * 100) / 1e8) + 1);
export const parseCzkInput = (text: string): CzkAmount | null => {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/u.exec(
    text.replace(/\s/gu, "").replace(",", "."),
  );
  const n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : 0;
  return n > 0 ? CzkAmount.make(n) : null;
};
export type KeypadKey =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "."
  | "⌫"
  | "C";
export const MAX_AMOUNT = CzkAmount.make(100_000_000);
export const keypadAmount = (input: string): CzkAmount => {
  const [w = "", f = ""] = input.split(",");
  return CzkAmount.make(Number(w || 0) * 100 + Number(f.padEnd(2, "0")));
};
export const pressKeypadKey = (
  input: string,
  key: KeypadKey,
  max = MAX_AMOUNT,
) => {
  if (key === "C") return "";
  if (key === "⌫") return input.slice(0, -1);
  if (key === ".") return input.includes(",") ? input : `${input || "0"},`;
  if ((input.split(",")[1]?.length ?? 0) >= 2) return input;
  const next = input === "0" ? key : `${input}${key}`;
  return keypadAmount(next) <= max ? next : input;
};
export const canRequestPayment = (input: string) => keypadAmount(input) > 0;
export const formatKeypadInput = (
  input: string,
  sep: { readonly group: string; readonly decimal: string },
) => {
  const [w = "", f] = input.split(",");
  const g = (w || "0").replace(/\B(?=(\d{3})+(?!\d))/gu, sep.group);
  return f === undefined ? g : `${g}${sep.decimal}${f}`;
};
export const VariableSymbol = S.String.pipe(
  S.check(S.isPattern(/^[1-9]\d{0,9}$/)),
  S.brand("VariableSymbol"),
);
export type VariableSymbol = typeof VariableSymbol.Type;
// Uniform 10-digit random symbol (no timestamp) maximizes same-day collision resistance.
export const generateVariableSymbol = (): VariableSymbol => {
  const [hi = 0, lo = 0] = crypto.getRandomValues(new Uint32Array(2));
  return VariableSymbol.make(
    String(1e9 + (((hi % 2 ** 21) * 2 ** 32 + lo) % 9e9)),
  );
};
export const PaymentMethod = S.Literals(["bank", "lightning", "cashu"]);
export type PaymentMethod = typeof PaymentMethod.Type;
export const PaymentStatus = S.Literals(["pending", "paid", "cancelled"]);
export type PaymentStatus = typeof PaymentStatus.Type;
const canChangePaymentStatus = (from: PaymentStatus, to: PaymentStatus) =>
  from === "pending" ? to !== "pending" : from === "cancelled" && to === "paid";
export type TipChoice =
  | { readonly kind: "percent"; readonly percent: number }
  | { readonly kind: "fixed"; readonly tipCzk: CzkAmount }
  | { readonly kind: "none" };
export const TIP_PRESETS: readonly TipChoice[] = [
  ...[5, 10, 15, 20].map((percent) => ({ kind: "percent" as const, percent })),
  ...[2_000, 5_000].map((n) => ({
    kind: "fixed" as const,
    tipCzk: CzkAmount.make(n),
  })),
];
export const withTip = (base: CzkAmount, c: TipChoice) => {
  const tip = CzkAmount.make(
    c.kind === "percent"
      ? Math.round((base * c.percent) / 100)
      : c.kind === "fixed"
        ? c.tipCzk
        : 0,
  );
  return {
    amountCzk: CzkAmount.make(base + tip),
    tipCzk: tip > 0 ? tip : null,
  };
};
// Strip bidi overrides so sender notes cannot reorder surrounding UI text.
export const paymentNote = (memo: string | null): string | null => {
  const text = (memo ?? "")
    .replace(/[‪-‮⁦-⁩]/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  if (!text) return null;
  const cs = Array.from(text);
  return cs.length <= 280 ? text : `${cs.slice(0, 279).join("").trimEnd()}…`;
};
// ČNB "Kódy bank ČR" (cnb.cz, kody_bank_CR.csv), 2026-10-06.
const CZECH_BANKS: Readonly<Record<string, string>> = Object.fromEntries(
  `0100:Komerční banka, a.s.|0300:Československá obchodní banka, a. s.|0600:MONETA Money Bank, a.s.|0710:ČESKÁ NÁRODNÍ BANKA|0800:Česká spořitelna, a.s.|2010:Fio banka, a.s.|2060:Citfin, spořitelní družstvo|2070:TRINITY BANK a.s.|2100:ČSOB Hypoteční banka, a.s.|2200:Peněžní dům, spořitelní družstvo|2220:Artesa, spořitelní družstvo|2250:Banka CREDITAS a.s.|2600:Citibank Europe plc, organizační složka|2700:UniCredit Bank Czech Republic and Slovakia, a.s.|3030:Air Bank a.s.|3060:PKO BP S.A., Czech Branch|3500:ING Bank N.V.|4300:Národní rozvojová banka, a.s.|5500:Raiffeisenbank a.s.|5800:J&T BANKA, a.s.|6000:PPF banka a.s.|6200:COMMERZBANK Aktiengesellschaft, pobočka Praha|6210:mBank S.A., organizační složka|6300:BNP Paribas S.A., pobočka Česká republika|6363:Partners Banka, a.s.|6600:Banking Circle S.A., Czech Republic|6700:Všeobecná úverová banka a.s., pobočka Praha|6800:Sberbank CZ, a.s. v likvidaci|7910:Deutsche Bank Aktiengesellschaft Filiale Prag, organizační složka|7950:Raiffeisen stavební spořitelna a.s.|7960:ČSOB Stavební spořitelna, a.s.|7970:MONETA Stavební Spořitelna, a.s.|7990:Modrá pyramida stavební spořitelna, a.s.|8030:Volksbank Raiffeisenbank Nordoberpfalz eG pobočka Cheb|8040:Oberbank AG pobočka Česká republika|8060:Stavební spořitelna České spořitelny, a.s.|8090:Česká exportní banka, a.s.|8150:HSBC Continental Europe, Czech Republic|8198:FAS finance company s.r.o.|8220:Payment execution s.r.o.|8250:Bank of China (CEE) Ltd. Prague Branch|8255:Bank of Communications Co., Ltd., Prague Branch odštěpný závod|8265:Industrial and Commercial Bank of China Limited, Prague Branch, odštěpný závod|8500:Multitude Bank p.l.c.|8610:Devizová burza a.s.|8620:Comgate a.s.|8660:PAYMONT, UAB`
    .split("|")
    .map((e) => [e.slice(0, 4), e.slice(5)]),
);
export type CzechAccountErrorReason =
  | "invalidFormat"
  | "invalidChecksum"
  | "unknownBank";
interface CzechAccount {
  readonly prefix: string;
  readonly number: string;
  readonly bankCode: string;
}
type AccRes = Result.Result<CzechAccount, CzechAccountErrorReason>;
const IBAN_RE = /^CZ(\d{2})(\d{4})(\d{6})(\d{10})$/;
const W11 = [6, 3, 7, 9, 10, 5, 8, 4, 2, 1];
const mod11 = (d: string) =>
  W11.reduce((s, w, i) => s + w * Number(d.padStart(10, "0")[i]), 0) % 11 === 0;
const mod97 = (d: string) =>
  [...d].reduce((r, c) => (r * 10 + Number(c)) % 97, 0);
const validateAcc = (a: CzechAccount): AccRes =>
  a.number.replace(/0/g, "").length < 2
    ? fail("invalidFormat")
    : !mod11(a.prefix) || !mod11(a.number)
      ? fail("invalidChecksum")
      : Object.hasOwn(CZECH_BANKS, a.bankCode)
        ? ok(a)
        : fail("unknownBank");
export const parseCzechAccount = (input: string): AccRes => {
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(
    input.replace(/\s/g, ""),
  );
  if (!m) return fail("invalidFormat");
  const [, pre = "", num = "", bankCode = ""] = m;
  return validateAcc({
    prefix: pre.padStart(6, "0"),
    number: num.padStart(10, "0"),
    bankCode,
  });
};
export const ibanToCzechAccount = (iban: string): AccRes => {
  const m = IBAN_RE.exec(iban.replace(/\s/g, "").toUpperCase());
  if (!m) return fail("invalidFormat");
  const [, check = "", bankCode = "", prefix = "", number = ""] = m;
  return mod97(`${bankCode}${prefix}${number}1235${check}`) !== 1
    ? fail("invalidChecksum")
    : validateAcc({ prefix, number, bankCode });
};
export const CzechIban = S.String.pipe(
  S.check(
    S.isPattern(IBAN_RE),
    S.makeFilter((i: string) => isOk(ibanToCzechAccount(i))),
  ),
  S.brand("CzechIban"),
);
export type CzechIban = typeof CzechIban.Type;
export const czechAccountToIban = (a: CzechAccount): CzechIban => {
  const bban = `${a.bankCode}${a.prefix}${a.number}`;
  return CzechIban.make(
    `CZ${String(98 - mod97(`${bban}123500`)).padStart(2, "0")}${bban}`,
  );
};
export const formatCzechAccount = (a: CzechAccount) => {
  const p = a.prefix.replace(/^0+/, "");
  return `${p ? `${p}-` : ""}${a.number.replace(/^0+/, "")}/${a.bankCode}`;
};
export const formatCzechIban = (iban: CzechIban) =>
  Result.match(ibanToCzechAccount(iban), {
    onSuccess: formatCzechAccount,
    onFailure: () => iban,
  });
export const czechBankName = (code: string) => CZECH_BANKS[code] ?? null;
const SPD_ESC: Record<string, string> = { "*": "%2A", "+": "%2B", "%": "%25" };
export const buildSpd = (p: {
  iban: CzechIban;
  amount: CzkAmount;
  variableSymbol?: VariableSymbol | undefined;
  recipientName?: string | undefined;
}) => {
  const ascii = (p.recipientName ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim();
  let rn = "";
  for (const ch of ascii) {
    const e = SPD_ESC[ch] ?? ch;
    if (rn.length + e.length > 35) break;
    rn += e;
  }
  const am = `${Math.floor(p.amount / 100)}.${String(p.amount % 100).padStart(2, "0")}`;
  const parts = ["SPD", "1.0", `ACC:${p.iban}`, `AM:${am}`, "CC:CZK"];
  if (rn.trimEnd()) parts.push(`RN:${rn.trimEnd()}`);
  if (p.variableSymbol) parts.push(`X-VS:${p.variableSymbol}`);
  return [...parts, "PT:IP"].join("*");
};
export const isMonetaIban = (iban: CzechIban) =>
  Result.match(ibanToCzechAccount(iban), {
    onSuccess: (a) => a.bankCode === "0600",
    onFailure: () => false,
  });
const optN = <T extends S.Top>(s: T) => opt(S.NullOr(s));
const optO = <F extends S.Struct.Fields>(f: F) => optN(S.Struct(f));
const PageS = S.Struct({
  pageCount: optN(S.Number),
  transactions: optN(S.Array(S.Unknown)),
});
const TxS = S.Struct({
  entryReference: optN(S.String),
  amount: S.Struct({
    value: S.Union([S.Number, S.String]),
    currency: optN(S.String),
  }),
  creditDebitIndicator: S.String,
  reversalIndicator: optN(S.Boolean),
  status: optN(S.String),
  entryDetails: optO({
    transactionDetails: optO({
      references: optO({ endToEndIdentification: optN(S.String) }),
      remittanceInformation: optO({
        structured: optO({
          creditorReferenceInformation: optO({
            reference: optN(S.Union([S.String, S.Array(S.String)])),
          }),
        }),
      }),
    }),
  }),
});
const AccountsS = S.Struct({ accounts: optN(S.Array(S.Unknown)) });
const AccountS = S.Struct({
  id: S.String,
  identification: optO({ iban: optN(S.String) }),
});
const isVs = S.is(VariableSymbol);
const vsIn = (text: string): VariableSymbol | null => {
  const d = /(?:^|[^A-Z0-9])VS:?\s*0*(\d{1,10})(?!\d)/iu.exec(text)?.[1];
  return d !== undefined && isVs(d) ? VariableSymbol.make(d) : null;
};
export const readBankTransfers = (page: unknown) => {
  const out: {
    id: string | null;
    amountCzk: CzkAmount;
    vs: VariableSymbol | null;
  }[] = [];
  for (const entry of dec(PageS, page)?.transactions ?? []) {
    const tx = dec(TxS, entry);
    const st = tx?.status?.toUpperCase();
    const cur = tx?.amount.currency?.toUpperCase();
    if (
      !tx ||
      tx.creditDebitIndicator.toUpperCase() !== "CRDT" ||
      tx.reversalIndicator ||
      (st != null && st !== "BOOK" && st !== "PDNG") ||
      (cur != null && cur !== "CZK")
    )
      continue;
    const v = tx.amount.value;
    const num =
      typeof v === "number"
        ? v
        : Number(v.replace(/\s/gu, "").replace(",", "."));
    const amountCzk = Number.isFinite(num) ? Math.round(num * 100) : 0;
    if (amountCzk <= 0) continue;
    const d = tx.entryDetails?.transactionDetails;
    const ref =
      d?.remittanceInformation?.structured?.creditorReferenceInformation
        ?.reference;
    const vs =
      vsIn(typeof ref === "string" ? ref : (ref ?? []).join(",")) ??
      vsIn(d?.references?.endToEndIdentification ?? "");
    out.push({
      id: tx.entryReference ?? null,
      amountCzk: CzkAmount.make(amountCzk),
      vs,
    });
  }
  return out;
};
export type BankTransfer = ReturnType<typeof readBankTransfers>[number];
export const readBankHistoryPage = (page: unknown) => ({
  pageCount: Math.max(1, dec(PageS, page)?.pageCount ?? 1),
  transfers: readBankTransfers(page),
});
export const bankTransferPaying = (
  p: { readonly vs: VariableSymbol; readonly amountCzk: CzkAmount },
  list: readonly BankTransfer[],
) => list.find((t) => t.vs === p.vs && t.amountCzk >= p.amountCzk) ?? null;
const compactIban = (iban: string) => iban.replace(/\s/gu, "").toUpperCase();
export const readBankAccounts = (body: unknown) =>
  (dec(AccountsS, body)?.accounts ?? []).flatMap((e) => {
    const a = dec(AccountS, e);
    const iban = a?.identification?.iban;
    return a
      ? [{ id: a.id, iban: iban == null ? null : compactIban(iban) }]
      : [];
  });
export type BankAccount = ReturnType<typeof readBankAccounts>[number];
export const bankAccountIdFor = (
  accounts: readonly BankAccount[],
  iban: CzechIban,
) => accounts.find((a) => a.iban === compactIban(iban))?.id ?? null;
const pad2 = (n: number) => String(n).padStart(2, "0");
const isoDt = (sec: number) => {
  const d = new Date(sec * 1000);
  const off = -d.getTimezoneOffset();
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${off < 0 ? "-" : "+"}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
};
export const bankHistoryRange = (createdAtSec: number, nowSec: number) => ({
  fromDate: isoDt(Math.floor(startOfDaySec(createdAtSec)) - 86_400),
  toDate: isoDt(nowSec),
});
export type BankHistoryRange = ReturnType<typeof bankHistoryRange>;
export const buildCashuRequest = (r: {
  sats: Sats;
  mintUrl: string;
  deviceNprofile: string;
  paymentId: string;
}) =>
  LS.encodeNostrPaymentRequest({
    amount: r.sats,
    mintUrls: [r.mintUrl],
    recipientNprofile: r.deviceNprofile,
    requestId: LS.PaymentRequestId.make(r.paymentId),
  });
export const buildBitcoinPaymentUri = (invoice: string, creq: string) =>
  LS.buildBip321PaymentUri({ lightning: invoice, creq }) ??
  `bitcoin:?lightning=${invoice}`;
export interface IncomingCashu {
  mint: string;
  amount: number;
  unit: string | null;
  requestId: string | null;
  memo: string | null;
}
export const readIncomingCashu = (text: string): IncomingCashu | null => {
  const p = LS.decodePaymentRequestPayload(text);
  if (p)
    return {
      mint: p.mint,
      amount: p.amount,
      unit: p.unit,
      requestId: p.requestId,
      memo: p.memo,
    };
  const tok = LS.extractTokenText(text);
  const r = tok ? LS.parseTokenText(tok) : null;
  return r?.mint
    ? {
        mint: r.mint,
        amount: r.amount,
        unit: r.unit,
        requestId: null,
        memo: r.memo,
      }
    : null;
};
const normMint = (m: string) => m.trim().replace(/\/+$/u, "").toLowerCase();
export const minimumBitcoinSats = (ppk: number | null) =>
  Sats.make(10 * Math.max(1, Math.ceil((ppk ?? 0) / 1000)));
export type WithdrawTarget =
  | {
      kind: "cashu_chat";
      pubkey: LN.Pubkey;
      npub: string;
      address?: string | undefined;
    }
  | { kind: "lightning_invoice"; invoice: LS.Bolt11Invoice; amountSats: number }
  | { kind: "lightning_address"; target: string };
const PROFILE_RE = /^(?:https?:\/\/)?(?:[\w-]+\.)*linky\.fit\/p\/([^/?#\s]+)/iu;
const parsePubkeyInput = (text: string): LN.Pubkey | null => {
  const t = text.trim();
  const linked = PROFILE_RE.exec(t)?.[1];
  try {
    const val = (linked === undefined ? t : decodeURIComponent(linked)).replace(
      /^nostr:/iu,
      "",
    );
    return LN.parsePubkey(val) ?? LN.decodeNprofilePubkey(val.toLowerCase());
  } catch {
    return null;
  }
};
const lnTarget = (v: string): WithdrawTarget | null => {
  if (/^ln(bc|tb|bcrt)/iu.test(v)) {
    const inv = LS.getPayableLightningInvoice(v.toLowerCase());
    return inv
      ? {
          kind: "lightning_invoice",
          invoice: LS.Bolt11Invoice.make(inv.invoice),
          amountSats: inv.amountSat,
        }
      : null;
  }
  return v !== "" && LS.isLnurlPayTarget(v)
    ? { kind: "lightning_address", target: v }
    : null;
};
export const parseWithdrawTarget = (text: string): WithdrawTarget | null => {
  const t = text.trim();
  const pk = parsePubkeyInput(t);
  if (pk) return { kind: "cashu_chat", pubkey: pk, npub: LN.encodeNpub(pk) };
  if (PROFILE_RE.test(t)) return null;
  const bip = LS.parseBip321Uri(t);
  const leg = bip ? (bip.lightning ?? bip.lnurl ?? bip.lnAddress) : t;
  return leg ? lnTarget(LS.stripLightningPrefix(leg)) : null;
};
export const DEFAULT_CONTACT_DOMAIN = "linky.fit";
export const parseContactInput = (text: string) => {
  const t = text.trim();
  if (!t) return null;
  const pubkey = parsePubkeyInput(t);
  if (pubkey) return { kind: "pubkey" as const, pubkey };
  const at = t.indexOf("@");
  const name = (at < 0 ? t : t.slice(0, at)).toLowerCase();
  const domain = (
    at < 0 ? DEFAULT_CONTACT_DOMAIN : t.slice(at + 1)
  ).toLowerCase();
  return /^[a-z0-9._-]+$/iu.test(name) &&
    /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/iu.test(domain) &&
    !/^npub1/u.test(name)
    ? { kind: "nip05" as const, name, domain, address: `${name}@${domain}` }
    : null;
};
export const nip05Url = (i: { name: string; domain: string }) =>
  `https://${i.domain}/.well-known/nostr.json?name=${encodeURIComponent(i.name)}`;
const Nip05Doc = S.Struct({ names: S.Record(S.String, S.Unknown) });
export type Nip05Document = typeof Nip05Doc.Type;
export const readNip05Document = (body: unknown) => dec(Nip05Doc, body);
export const readNip05Response = (body: unknown, name: string) => {
  const v = readNip05Document(body)?.names[name];
  return typeof v === "string" ? LN.parsePubkey(v.toLowerCase()) : null;
};
export const parseSats = (text: string) => {
  const d = text.replace(/\s/gu, "");
  const n = /^\d{1,15}$/u.test(d) ? Number(d) : 0;
  return n > 0 ? n : null;
};

export type SettingsRepository = SY.SettingsRepository;
const ACCOUNT_KEY = "linky.fazole.account";
const StoredAcc = S.fromJsonString(
  S.Struct({
    recoverySeed: S.String,
    nsec: S.String,
    appMnemonic: S.String,
    cashuSeedHex: S.String,
  }),
);
const mkAcc = (
  recoverySeed: string,
  secretKey: LN.NostrSecretKey,
  pubkey: LN.Pubkey,
  appMnemonic: string,
  cashuSeed: LS.Bip39Seed,
) => ({
  recoverySeed,
  secretKey,
  pubkey,
  npub: LN.encodeNpub(pubkey),
  appMnemonic,
  cashuSeed,
});
export type Account = ReturnType<typeof mkAcc>;
export class InvalidRecoverySeed extends S.TaggedError<InvalidRecoverySeed>()(
  "InvalidRecoverySeed",
  {},
) {}
export const deriveAccount = (
  recoverySeed: string,
): Effect.Effect<Account, InvalidRecoverySeed> =>
  Effect.gen(function* () {
    const share = yield* ID.parseSlip39Share(recoverySeed);
    const ms = yield* ID.recoverMasterSecretFromSlip39Share(share);
    const layer = ID.IdentityProvider.layer.pipe(
      Layer.provide(Layer.succeed(ID.MasterSecretProvider, ms)),
    );
    const id = yield* Effect.provide(ID.IdentityProvider, layer);
    const index = yield* ID.parseOwnerLaneIndex(0);
    const [mn] = yield* ID.deriveOwnerMnemonicsFromMasterSecret(ms, [
      { role: "meta" as const, index },
    ]);
    if (!mn || SY.appOwnerFromMnemonic(mn) === null)
      return yield* new InvalidRecoverySeed();
    const cs = LS.Bip39Seed.make(yield* id.cashuWalletSeed);
    return mkAcc(share, id.nostrSigningKey, id.nostrPublicKey, mn, cs);
  }).pipe(
    Effect.catchTags({
      IdentityDerivationError: () => Effect.fail(new InvalidRecoverySeed()),
      IdentityProviderError: () => Effect.fail(new InvalidRecoverySeed()),
    }),
  );
export const createRecoverySeed = ID.createSlip39Share().pipe(Effect.orDie);
export const looksLikeRecoverySeed = ID.looksLikeSlip39Share;
export const loadStoredAccount = (kv: KeyValueStorage): Account | null => {
  const s = dec(StoredAcc, kv.getItem(ACCOUNT_KEY));
  const sk = s ? LN.decodeNsec(s.nsec) : null;
  const cs = s ? dec(LS.Bip39Seed, hexToBytes(s.cashuSeedHex)) : null;
  return s && sk && cs
    ? mkAcc(s.recoverySeed, sk, LN.derivePubkey(sk), s.appMnemonic, cs)
    : null;
};
export const storeAccount = (kv: KeyValueStorage, a: Account) =>
  kv.setItem(
    ACCOUNT_KEY,
    S.encodeSync(StoredAcc)({
      recoverySeed: a.recoverySeed,
      nsec: LN.encodeNsec(a.secretKey),
      appMnemonic: a.appMnemonic,
      cashuSeedHex: bytesToHex(a.cashuSeed),
    }),
  );
export const makeRepositories = (store: SY.LinkyStore) => ({
  store,
  transactions: SY.makeTransactionsRepository(store),
  settings: SY.makeSettingsRepository(store),
  wallet: SY.makeWalletRepository(store),
  conversations: SY.makeConversationsRepository(store),
});
export const whenHydrated = async (store: SY.LinkyStore) => {
  let unsub = () => {};
  await new Promise<void>((res) => {
    unsub = store.subscribeHydration(res);
    void run(store.hydrated).then((h) => h && res());
  });
  unsub();
};
export const SHOP_SETTING_KEY = "fazole.shop";
export const ShopName = S.String.pipe(
  S.check(S.isTrimmed(), S.isNonEmpty(), S.isMaxLength(100)),
);
export const ShopPicture = S.String.pipe(
  S.check(S.isPattern(/^https:\/\/\S+$/u), S.isMaxLength(500)),
);
const ShopJson = S.fromJsonString(
  S.Struct({
    name: opt(ShopName),
    iban: opt(CzechIban),
    picture: opt(ShopPicture),
  }),
);
export interface ShopProfile {
  readonly name: string | null;
  readonly iban: CzechIban | null;
  readonly picture: string | null;
}
export const readShop = (s: SettingsRepository) =>
  Effect.map(s.getRaw(SHOP_SETTING_KEY), (v): ShopProfile | null => {
    const d = dec(ShopJson, v);
    return d
      ? {
          name: d.name ?? null,
          iban: d.iban ?? null,
          picture: d.picture ?? null,
        }
      : null;
  });
export const saveShop = (s: SettingsRepository, shop: ShopProfile) =>
  s.setRaw(
    SHOP_SETTING_KEY,
    S.encodeSync(ShopJson)({
      ...optK("name", shop.name),
      ...optK("iban", shop.iban),
      ...optK("picture", shop.picture),
    }),
  );
export const BITCOIN_QR_SETTING_KEY = "fazole.bitcoinQr";
export const BITCOIN_QR_MODES = ["universal", "cashu", "lightning"] as const;
export type BitcoinQrMode = (typeof BITCOIN_QR_MODES)[number];
// "universal" is persisted as "combined" for compatibility with the first release.
const isStoredQr = S.is(S.Literals(["combined", "cashu", "lightning"]));
export const readBitcoinQrMode = (s: SettingsRepository) =>
  Effect.map(
    s.getRaw(BITCOIN_QR_SETTING_KEY),
    (v): BitcoinQrMode => (isStoredQr(v) && v !== "combined" ? v : "universal"),
  );
export const saveBitcoinQrMode = (s: SettingsRepository, m: BitcoinQrMode) =>
  s.setRaw(BITCOIN_QR_SETTING_KEY, m === "universal" ? "combined" : m);
export const readOfferTips = (s: SettingsRepository) =>
  Effect.map(s.getRaw("fazole.tips"), (v) => v !== "off");
export const saveOfferTips = (s: SettingsRepository, on: boolean) =>
  s.setRaw("fazole.tips", on ? "on" : "off");
const PROD_MINTS = [
  "https://cashu.cz",
  "https://mint.minibits.cash/Bitcoin",
  "https://kashu.me",
];
export const readMintUrl = (s: SettingsRepository, fallback: string) =>
  Effect.map(s.getRaw("fazole.mintUrl"), (v) =>
    v !== null && LS.parseMintUrl(v) !== null ? v : fallback,
  );
export const saveMintUrl = (s: SettingsRepository, url: string) =>
  s.setRaw("fazole.mintUrl", url);
export const parseMintUrlInput = (value: string): string | null => {
  const t = value.trim();
  const m = t
    ? LS.parseMintUrl(/^https?:\/\//i.test(t) ? t : `https://${t}`)
    : null;
  if (!m) return null;
  try {
    return new URL(m).hostname.includes(".") || LS.isTestMintUrl(m) ? m : null;
  } catch {
    return null;
  }
};
export const offeredMints = (o: {
  defaultMintUrl: string;
  selectedMintUrl: string;
  fundedMints: readonly string[];
}) => {
  const dev = LS.isTestMintUrl(o.defaultMintUrl);
  const all = [
    ...(dev ? [o.defaultMintUrl] : PROD_MINTS),
    o.selectedMintUrl,
    ...o.fundedMints,
  ].map((m) => LS.parseMintUrl(m) ?? m);
  return all.filter(
    (m, i) => all.indexOf(m) === i && (dev || !LS.isTestMintUrl(m)),
  );
};
const MonetaToken = S.String.pipe(S.check(S.isPattern(/^\S{8,800}$/u)));
const MonetaJson = S.fromJsonString(
  S.Struct({ token: MonetaToken, accountId: S.String, iban: CzechIban }),
);
export type MonetaConnection = typeof MonetaJson.Type;
export const readMonetaConnection = (s: SettingsRepository) =>
  Effect.map(s.getRaw("fazole.moneta"), (v) => dec(MonetaJson, v));
export const saveMonetaConnection = (
  s: SettingsRepository,
  c: MonetaConnection | null,
) => s.setRaw("fazole.moneta", c ? S.encodeSync(MonetaJson)(c) : "{}");
export const parseMonetaTokenInput = (v: string) =>
  S.is(MonetaToken)(v.trim()) ? v.trim() : null;
const PledgeJson = S.fromJsonString(
  S.Struct({
    pubkey: LN.Pubkey,
    address: opt(S.String),
    amountCzk: CzkAmount,
    createdAtSec: S.Int,
  }),
);
export interface Pledge {
  readonly pubkey: LN.Pubkey;
  readonly address: string | null;
  readonly amountCzk: CzkAmount;
  readonly createdAtSec: number;
}
export const readPledge = (s: SettingsRepository) =>
  Effect.map(s.getRaw("fazole.pledge"), (v): Pledge | null => {
    const d = dec(PledgeJson, v);
    return d ? { ...d, address: d.address ?? null } : null;
  });
export const savePledge = (s: SettingsRepository, p: Pledge | null) =>
  s.setRaw(
    "fazole.pledge",
    p
      ? S.encodeSync(PledgeJson)({
          pubkey: p.pubkey,
          ...optK("address", p.address),
          amountCzk: p.amountCzk,
          createdAtSec: p.createdAtSec,
        })
      : "{}",
  );

const OWNED_KEY = "linky.fazole.ownedInflows";
const InflowIds = S.fromJsonString(S.Array(S.String));
const readOwned = (kv: KeyValueStorage) =>
  (dec(InflowIds, kv.getItem(OWNED_KEY)) ?? []).filter(TransactionId.is);
const TxIdStr = S.String.pipe(
  S.check(S.makeFilter((v: string) => TransactionId.is(v))),
);
const FazoleApp = S.Literal("fazole");
const BtcLegS = S.Struct({
  sats: Sats,
  czkPerBtc: S.Finite,
  mintUrl: S.String,
  paymentRequest: S.String,
  quoteId: S.NullOr(S.String),
  invoice: S.NullOr(S.String),
});
export type BitcoinLeg = typeof BtcLegS.Type;
const PledgeRepS = S.Struct({ czk: CzkAmount, sources: S.Array(S.String) });
export type PledgeRepayment = typeof PledgeRepS.Type;
const CashuRcpS = S.Struct({ operationId: S.String, sats: S.Natural });
const Details = S.fromJsonString(
  S.Union([
    S.Struct({
      app: FazoleApp,
      kind: S.Literal("payment"),
      amountCzk: CzkAmount,
      tipCzk: opt(CzkAmount),
      vs: VariableSymbol,
      paidAtSec: opt(S.Int),
      bitcoin: opt(BtcLegS),
      cashuReceive: opt(CashuRcpS),
      payerPubkey: opt(LN.Pubkey),
      hiddenAtSec: opt(S.Int),
    }),
    S.Struct({
      app: FazoleApp,
      kind: S.Literal("receipt"),
      operationId: S.String,
      paymentId: opt(TxIdStr),
    }),
    S.Struct({
      app: FazoleApp,
      kind: S.Literal("direct"),
      operationId: S.String,
      payerPubkey: LN.Pubkey,
      czkPerBtc: opt(S.Finite),
      hiddenAtSec: opt(S.Int),
    }),
    S.Struct({
      app: FazoleApp,
      kind: S.Literal("withdrawal"),
      target: S.String,
      quoteId: opt(S.String),
      invoice: opt(S.String),
      operationId: opt(S.String),
      pledge: opt(PledgeRepS),
    }),
  ]),
);
const encDetails = S.encodeSync(Details);
const isPayMethod = S.is(PaymentMethod);
const WdKindS = S.Literals([
  "lightning_invoice",
  "lightning_address",
  "cashu_chat",
]);
const isWdKind = S.is(WdKindS);
type WithdrawalKind = typeof WdKindS.Type;
type WithdrawalStatus = "pending" | "done" | "failed";
const paySt = (s: SY.TransactionStatus): PaymentStatus =>
  s === "ok" ? "paid" : s === "pending" ? "pending" : "cancelled";
const payRowSt = (s: PaymentStatus): SY.TransactionStatus =>
  s === "paid" ? "ok" : s === "cancelled" ? "declined" : "pending";
const wdSt = (s: SY.TransactionStatus): WithdrawalStatus =>
  s === "ok" ? "done" : s === "pending" ? "pending" : "failed";
const wdRowSt = (s: WithdrawalStatus): SY.TransactionStatus =>
  s === "done" ? "ok" : s === "failed" ? "error" : "pending";
const parseFazoleRows = (rows: readonly SY.TransactionRecord[]) => {
  const payments = [];
  const receipts = [];
  const directTransfers = [];
  const withdrawals = [];
  for (const r of [...rows].sort((a, b) => b.createdAtSec - a.createdAtSec)) {
    const v = dec(Details, r.detailsJson);
    if (!v) continue;
    if (v.kind === "payment")
      payments.push({
        id: r.id,
        amountCzk: v.amountCzk,
        tipCzk: v.tipCzk ?? null,
        vs: v.vs,
        status: paySt(r.status),
        method: isPayMethod(r.method) ? r.method : null,
        createdAtSec: r.createdAtSec,
        paidAtSec: v.paidAtSec ?? null,
        bitcoin: v.bitcoin ?? null,
        cashuReceive: v.cashuReceive ?? null,
        payerPubkey: v.payerPubkey ?? null,
        hiddenAtSec: v.hiddenAtSec ?? null,
      });
    else if (v.kind === "receipt" && r.amount !== null) {
      const method: "cashu" | "lightning" =
        r.method === "lightning" ? "lightning" : "cashu";
      receipts.push({
        id: r.id,
        method,
        sats: r.amount,
        receivedAtSec: r.createdAtSec,
        operationId: v.operationId,
        paymentId:
          v.paymentId && TransactionId.is(v.paymentId) ? v.paymentId : null,
      });
    } else if (v.kind === "direct" && r.amount !== null && r.mint !== null)
      directTransfers.push({
        id: r.id,
        sats: r.amount,
        czkPerBtc: v.czkPerBtc ?? null,
        receivedAtSec: r.createdAtSec,
        operationId: v.operationId,
        mintUrl: r.mint,
        payerPubkey: v.payerPubkey,
        note: r.note,
        hiddenAtSec: v.hiddenAtSec ?? null,
      });
    else if (v.kind === "withdrawal" && isWdKind(r.method) && r.amount !== null)
      withdrawals.push({
        id: r.id,
        kind: r.method,
        status: wdSt(r.status),
        target: v.target,
        amountSats: r.amount,
        feeSats: r.fee,
        createdAtSec: r.createdAtSec,
        mintUrl: r.mint ?? "",
        quoteId: v.quoteId ?? null,
        invoice: v.invoice ?? null,
        operationId: v.operationId ?? null,
        error: r.error,
        pledge: v.pledge ?? null,
      });
  }
  return { payments, receipts, directTransfers, withdrawals };
};
export const readFazoleRecords = (txs: SY.TransactionsRepository) =>
  Effect.map(txs.all, parseFazoleRows);
type RecordSet = ReturnType<typeof parseFazoleRows>;
export type Payment = RecordSet["payments"][number];
type Receipt = RecordSet["receipts"][number];
export type DirectTransfer = RecordSet["directTransfers"][number];
export type Withdrawal = RecordSet["withdrawals"][number];

export const paymentNamedBy = (
  inc: IncomingCashu,
  payments: readonly Payment[],
) =>
  inc.requestId === null || (inc.unit !== null && inc.unit !== "sat")
    ? null
    : (payments.find(
        (p) =>
          p.id === inc.requestId &&
          p.bitcoin !== null &&
          normMint(p.bitcoin.mintUrl) === normMint(inc.mint),
      ) ?? null);
export type HistoryEntry = (
  | { kind: "payment"; payment: Payment }
  | { kind: "direct"; transfer: DirectTransfer }
) & { id: TransactionId; atSec: number; receivedCzk: CzkAmount };
export const canHideFromHistory = (e: HistoryEntry) =>
  e.kind === "direct" || e.payment.status !== "pending";
export const directTransferCzk = (t: DirectTransfer) =>
  t.czkPerBtc === null ? null : satsToCzk(t.sats, t.czkPerBtc);
export const historyEntries = (
  payments: readonly Payment[],
  transfers: readonly DirectTransfer[],
): HistoryEntry[] => [
  ...payments
    .filter((p) => p.hiddenAtSec === null)
    .map(
      (payment): HistoryEntry => ({
        kind: "payment",
        id: payment.id,
        atSec: payment.createdAtSec,
        receivedCzk:
          payment.status === "paid" ? payment.amountCzk : CzkAmount.make(0),
        payment,
      }),
    ),
  ...transfers
    .filter((t) => t.hiddenAtSec === null)
    .map(
      (transfer): HistoryEntry => ({
        kind: "direct",
        id: transfer.id,
        atSec: transfer.receivedAtSec,
        receivedCzk: directTransferCzk(transfer) ?? CzkAmount.make(0),
        transfer,
      }),
    ),
];
export const groupByDay = (entries: readonly HistoryEntry[]) => {
  const days = new Map<number, HistoryEntry[]>();
  for (const e of entries) {
    const d = startOfDaySec(e.atSec);
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  return [...days]
    .sort(([a], [b]) => b - a)
    .map(([startSec, list]) => ({
      startSec,
      paidTotal: CzkAmount.make(list.reduce((s, e) => s + e.receivedCzk, 0)),
      entries: [...list].sort((a, b) => b.atSec - a.atSec),
    }));
};
export const relativeDay = (
  startSec: number,
  nowSec: number,
): "today" | "yesterday" | null => {
  const today = new Date(startOfDaySec(nowSec) * 1000);
  if (startSec * 1000 === today.getTime()) return "today";
  today.setDate(today.getDate() - 1);
  return startSec * 1000 === today.getTime() ? "yesterday" : null;
};
const repayments = (p: Pledge, ws: readonly Withdrawal[]) =>
  ws.filter(
    (w) =>
      w.pledge !== null &&
      w.status !== "failed" &&
      w.createdAtSec >= p.createdAtSec,
  );
export const pledgeRepaidCzk = (p: Pledge, ws: readonly Withdrawal[]) =>
  CzkAmount.make(
    Math.min(
      p.amountCzk,
      repayments(p, ws).reduce((s, w) => s + (w.pledge?.czk ?? 0), 0),
    ),
  );
export const pledgeRemainingCzk = (p: Pledge, ws: readonly Withdrawal[]) =>
  CzkAmount.make(p.amountCzk - pledgeRepaidCzk(p, ws));
export const isPledgeSettled = (p: Pledge, ws: readonly Withdrawal[]) =>
  pledgeRemainingCzk(p, ws) === 0 &&
  repayments(p, ws).every((w) => w.status === "done");
export const FORWARD_RETRY_SEC = 600;
export const unforwardedInflows = (p: Pledge, r: RecordSet, nowSec: number) => {
  const held = new Set(
    r.withdrawals.flatMap((w) =>
      w.pledge &&
      w.createdAtSec >= p.createdAtSec &&
      (w.status !== "failed" || w.createdAtSec > nowSec - FORWARD_RETRY_SEC)
        ? w.pledge.sources
        : [],
    ),
  );
  const add = (
    id: string,
    atSec: number,
    sats: number,
    ownerId: TransactionId | null = null,
  ) =>
    sats > 0 && atSec >= p.createdAtSec && !held.has(id)
      ? [{ id, atSec, sats, ownerId }]
      : [];
  return [
    ...r.payments.flatMap((x) => {
      const s =
        x.status !== "paid" || !x.bitcoin
          ? 0
          : x.method === "lightning"
            ? x.bitcoin.sats
            : x.method === "cashu"
              ? (x.cashuReceive?.sats ?? 0)
              : 0;
      return add(x.id, x.paidAtSec ?? x.createdAtSec, s, x.id);
    }),
    ...r.receipts.flatMap((x) =>
      add(x.id, x.receivedAtSec, x.sats, x.paymentId),
    ),
    ...r.directTransfers.flatMap((x) => add(x.id, x.receivedAtSec, x.sats)),
  ].sort((a, b) => a.atSec - b.atSec);
};
export const planForward = (rem: CzkAmount, sats: number, rate: number) => {
  if (rem <= 0 || sats <= 0) return null;
  const owed = czkToSats(rem, rate);
  return sats >= owed
    ? { amountSats: owed, czk: rem }
    : {
        amountSats: sats,
        czk: CzkAmount.make(Math.min(rem, satsToCzk(sats, rate))),
      };
};
export const repaymentCzkFor = (
  plan: { amountSats: number; czk: CzkAmount },
  sats: number,
  rate: number,
) =>
  sats >= plan.amountSats
    ? plan.czk
    : CzkAmount.make(Math.min(plan.czk, satsToCzk(sats, rate)));
const csCzk = (a: CzkAmount) =>
  new Intl.NumberFormat("cs-CZ", {
    minimumFractionDigits: a % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(a / 100);
const csSat = (n: number) =>
  new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(n);
// Fixed Czech wire messages for Linky chat regardless of app language.
export const exchangeRequestMessage = (name: string | null, a: CzkAmount) =>
  `${name ?? "Podnik bez názvu"} žádá o směnu ${csCzk(a)} Kč: hotovost za bitcoin.`;
export const pledgeOpenedMessage = (a: CzkAmount) =>
  `Přijato do zástavy ${csCzk(a)} Kč.`;
export const pledgeRepaymentMessage = (
  sats: number,
  czk: CzkAmount,
  rem: CzkAmount,
  total: CzkAmount,
) =>
  `Ze zástavy posláno ${csSat(sats)} sat (≈ ${csCzk(czk)} Kč). ${
    rem > 0
      ? `Zbývá doplatit ${csCzk(rem)} Kč.`
      : `Zástava ${csCzk(total)} Kč je splacená.`
  }`;

const pos = (v: number | null) => (v !== null && v > 0 ? v : null);
const payCols = (p: Payment) => ({
  createdAtSec: p.createdAtSec,
  direction: "in",
  status: payRowSt(p.status),
  method: p.method,
  amount: pos(p.bitcoin?.sats ?? null),
  mint: p.bitcoin?.mintUrl ?? null,
  unit: p.bitcoin ? "sat" : null,
  detailsJson: encDetails({
    app: "fazole",
    kind: "payment",
    amountCzk: p.amountCzk,
    vs: p.vs,
    ...optK("tipCzk", p.tipCzk),
    ...optK("paidAtSec", p.paidAtSec),
    ...optK("bitcoin", p.bitcoin),
    ...optK("cashuReceive", p.cashuReceive),
    ...optK("payerPubkey", p.payerPubkey),
    ...optK("hiddenAtSec", p.hiddenAtSec),
  }),
});
const wdCols = (w: Withdrawal) => ({
  createdAtSec: w.createdAtSec,
  direction: "out",
  status: wdRowSt(w.status),
  method: w.kind,
  amount: w.amountSats,
  fee: pos(w.feeSats),
  mint: w.mintUrl,
  unit: "sat",
  error: w.error === null ? null : w.error.slice(0, 1000),
  detailsJson: encDetails({
    app: "fazole",
    kind: "withdrawal",
    target: w.target,
    ...optK("quoteId", w.quoteId),
    ...optK("invoice", w.invoice),
    ...optK("operationId", w.operationId),
    ...optK("pledge", w.pledge),
  }),
});
const directCols = (t: DirectTransfer) => ({
  createdAtSec: t.receivedAtSec,
  direction: "in",
  status: "ok" as const,
  method: "cashu",
  amount: t.sats,
  mint: t.mintUrl,
  unit: "sat",
  note: t.note,
  detailsJson: encDetails({
    app: "fazole",
    kind: "direct",
    operationId: t.operationId,
    payerPubkey: t.payerPubkey,
    ...optK("czkPerBtc", t.czkPerBtc),
    ...optK("hiddenAtSec", t.hiddenAtSec),
  }),
});
type RowCols = SY.TransactionPatch & {
  createdAtSec: number;
  direction: string;
  status: SY.TransactionStatus;
};
// Evolu inserts omit empty optional columns instead of writing null.
const toInsert = (id: TransactionId, cols: RowCols): SY.TransactionInsert => ({
  ...Object.fromEntries(Object.entries(cols).filter(([, v]) => v !== null)),
  id,
  createdAtSec: cols.createdAtSec,
  direction: cols.direction,
  status: cols.status,
});
type PaidBy =
  | "bank"
  | "lightning"
  | {
      cashuReceive: { operationId: string; sats: number };
      payerPubkey?: LN.Pubkey | undefined;
    };
const opTxId = (opId: string) =>
  SY.transactionIdForOperation(LS.OperationId.make(opId));
export const makeLedger = (
  txs: SY.TransactionsRepository,
  kv: KeyValueStorage,
) => {
  const records = () => run(readFazoleRecords(txs));
  const savePay = async (p: Payment) => {
    await run(txs.update(p.id, payCols(p)));
    return p;
  };
  const findWd = async (id: TransactionId) =>
    (await records()).withdrawals.find((w) => w.id === id) ?? null;
  const saveWd = async (w: Withdrawal) => {
    await run(txs.update(w.id, wdCols(w)));
    return w;
  };
  const put = (id: TransactionId, cols: RowCols, ifAbsent = false) =>
    run((ifAbsent ? txs.insertIfAbsent : txs.insert)(toInsert(id, cols)));
  return {
    records,
    ownedHere: (): ReadonlySet<TransactionId> => new Set(readOwned(kv)),
    payment: async (id: string) =>
      (await records()).payments.find((p) => p.id === id) ?? null,
    createPayment: async (
      amountCzk: CzkAmount,
      tipCzk: CzkAmount | null = null,
    ) => {
      const p: Payment = {
        id: createId<"Transaction">(),
        amountCzk,
        tipCzk,
        vs: generateVariableSymbol(),
        status: "pending",
        method: null,
        createdAtSec: nowSeconds(),
        paidAtSec: null,
        bitcoin: null,
        cashuReceive: null,
        payerPubkey: null,
        hiddenAtSec: null,
      };
      const ids = readOwned(kv);
      if (!ids.includes(p.id))
        kv.setItem(
          OWNED_KEY,
          S.encodeSync(InflowIds)([...ids, p.id].slice(-1_000)),
        );
      await put(p.id, payCols(p));
      return p;
    },
    attachBitcoinLeg: (p: Payment, bitcoin: BitcoinLeg) =>
      savePay({ ...p, bitcoin }),
    clearLightningQuote: async (p: Payment) => {
      if (p.bitcoin)
        await savePay({
          ...p,
          bitcoin: { ...p.bitcoin, quoteId: null, invoice: null },
        });
    },
    completePayment: async (p: Payment, paidBy: PaidBy) => {
      if (!canChangePaymentStatus(p.status, "paid")) return false;
      const by =
        typeof paidBy === "string"
          ? { method: paidBy }
          : {
              method: "cashu" as const,
              cashuReceive: paidBy.cashuReceive,
              payerPubkey: paidBy.payerPubkey ?? null,
            };
      await savePay({
        ...p,
        status: "paid",
        paidAtSec: nowSeconds(),
        hiddenAtSec: null,
        ...by,
      });
      return true;
    },
    cancelPayment: async (p: Payment) => {
      if (!canChangePaymentStatus(p.status, "cancelled")) return false;
      await savePay({ ...p, status: "cancelled" });
      return true;
    },
    hideFromHistory: async (id: TransactionId) => {
      const { payments, directTransfers } = await records();
      const e = historyEntries(payments, directTransfers).find(
        (x) => x.id === id,
      );
      if (!e || !canHideFromHistory(e)) return false;
      const hiddenAtSec = nowSeconds();
      await (e.kind === "payment"
        ? savePay({ ...e.payment, hiddenAtSec })
        : run(
            txs.update(
              e.transfer.id,
              directCols({ ...e.transfer, hiddenAtSec }),
            ),
          ));
      return true;
    },
    hasReceipt: async (opId: string) => {
      const { payments, receipts, directTransfers } = await records();
      const id = opTxId(opId);
      return (
        receipts.some((r) => r.id === id) ||
        directTransfers.some((t) => t.id === id) ||
        payments.some((p) => p.cashuReceive?.operationId === opId)
      );
    },
    recordReceipt: async (r: Omit<Receipt, "id" | "receivedAtSec">) => {
      const detailsJson = encDetails({
        app: "fazole",
        kind: "receipt",
        operationId: r.operationId,
        ...optK("paymentId", r.paymentId),
      });
      await put(
        opTxId(r.operationId),
        {
          createdAtSec: nowSeconds(),
          direction: "in",
          status: "ok",
          method: r.method,
          amount: r.sats,
          unit: "sat",
          detailsJson,
        },
        true,
      );
    },
    recordDirectTransfer: async (
      t: Omit<DirectTransfer, "id" | "receivedAtSec" | "hiddenAtSec">,
    ) => {
      const full: DirectTransfer = {
        ...t,
        id: opTxId(t.operationId),
        receivedAtSec: nowSeconds(),
        hiddenAtSec: null,
      };
      await put(full.id, directCols(full), true);
    },
    createWithdrawal: async ({
      quoteId,
      invoice,
      pledge,
      ...f
    }: {
      kind: WithdrawalKind;
      target: string;
      amountSats: number;
      feeSats: number | null;
      mintUrl: string;
      quoteId?: string | undefined;
      invoice?: string | undefined;
      pledge?: PledgeRepayment | undefined;
    }) => {
      const id =
        quoteId === undefined
          ? createId<"Transaction">()
          : SY.transactionIdForQuote(
              "melt",
              LS.MintUrl.make(f.mintUrl),
              LS.QuoteId.make(quoteId),
            );
      const w: Withdrawal = {
        ...f,
        id,
        status: "pending",
        createdAtSec: nowSeconds(),
        quoteId: quoteId ?? null,
        invoice: invoice ?? null,
        operationId: null,
        error: null,
        pledge: pledge ?? null,
      };
      await put(w.id, wdCols(w));
      return w;
    },
    updateWithdrawal: async (
      id: TransactionId,
      patch: Partial<
        Pick<Withdrawal, "operationId" | "feeSats" | "amountSats">
      >,
    ) => {
      const cur = await findWd(id);
      if (!cur) throw new Error(`no withdrawal ${id}`);
      return saveWd({ ...cur, ...patch });
    },
    finishWithdrawal: async (
      id: TransactionId,
      out:
        | {
            status: "done";
            feeSats?: number | undefined;
            amountSats?: number | undefined;
          }
        | { status: "failed"; error: string },
    ) => {
      const cur = await findWd(id);
      if (cur?.status !== "pending") return;
      await saveWd(
        out.status === "done"
          ? {
              ...cur,
              status: "done",
              feeSats: out.feeSats ?? cur.feeSats,
              amountSats: out.amountSats ?? cur.amountSats,
            }
          : { ...cur, status: "failed", error: out.error },
      );
    },
  };
};
export type Ledger = ReturnType<typeof makeLedger>;

const supportContactId = SY.createIdFromString<"Contact">("fazole/support");
const supportConvId = SY.directConversationIdFor(supportContactId);
export type SupportMessageStatus = "pending" | "sent" | "failed";
export interface SupportMessage {
  readonly id: string;
  readonly direction: "in" | "out";
  readonly text: string;
  readonly createdAtSec: number;
  readonly status: SupportMessageStatus;
}
export const supportChatDays = (messages: readonly SupportMessage[]) => {
  const days: { startSec: number; messages: SupportMessage[] }[] = [];
  for (const m of messages) {
    const startSec = startOfDaySec(m.createdAtSec);
    const last = days.at(-1);
    if (last?.startSec === startSec) last.messages.push(m);
    else days.push({ startSec, messages: [m] });
  }
  return days;
};
export const readSupportChat = (convs: SY.ConversationsRepository) =>
  Effect.map(
    Effect.all([
      convs.messagesIn(supportConvId),
      convs.byId(supportConvId),
      convs.visibleSinceSec,
    ]),
    ([rows, conv, vis]) => {
      const messages = [...rows]
        .sort(
          (a, b) =>
            (a.createdAtSec ?? 0) - (b.createdAtSec ?? 0) ||
            a.createdAt.localeCompare(b.createdAt),
        )
        .flatMap((r): SupportMessage[] =>
          (r.direction === "in" || r.direction === "out") &&
          r.content !== null &&
          r.createdAtSec !== null
            ? [
                {
                  id: r.id,
                  direction: r.direction,
                  text: r.content,
                  createdAtSec: r.createdAtSec,
                  status:
                    r.status === "pending" || r.status === "failed"
                      ? r.status
                      : "sent",
                },
              ]
            : [],
        );
      const seen = Math.max(conv?.lastSeenAtSec ?? 0, vis ?? 0);
      return {
        messages,
        unread: messages.some(
          (m) => m.direction === "in" && m.createdAtSec > seen,
        ),
      };
    },
  );
export const storeSupportMessage = (
  convs: SY.ConversationsRepository,
  m: {
    rumorId: LN.RumorId;
    direction: "in" | "out";
    text: string;
    createdAtSec: number;
    author: LN.Pubkey;
    status: SupportMessageStatus;
    clientId: LN.ClientId | null;
  },
) =>
  Effect.flatMap(convs.ensureDirect(supportContactId), () =>
    convs.messages.insertIfAbsent({
      id: SY.nostrMessageIdFor(m.rumorId),
      conversationId: supportConvId,
      direction: m.direction,
      content: m.text,
      wrapId: `pending:${m.rumorId}`,
      rumorId: m.rumorId,
      pubkey: m.author,
      createdAtSec: m.createdAtSec,
      status: m.status,
      ...optK("clientId", m.clientId),
    }),
  );
export const setSupportMessageStatus = (
  convs: SY.ConversationsRepository,
  match: { rumorId: LN.RumorId } | { clientId: LN.ClientId },
  status: SupportMessageStatus,
) =>
  Effect.flatMap(convs.messagesIn(supportConvId), (rows) => {
    const row = rows.find((c) =>
      "rumorId" in match
        ? c.rumorId === match.rumorId
        : c.clientId === match.clientId,
    );
    return !row || row.status === status || row.status === "sent"
      ? Effect.void
      : convs.messages
          .update(row.id, { status })
          .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
  });
export const markSupportChatSeen = (
  convs: SY.ConversationsRepository,
  atSec: number,
) =>
  Effect.flatMap(convs.ensureDirect(supportContactId), () =>
    convs
      .markSeen(supportConvId, atSec)
      .pipe(Effect.catchTag("RowNotFound", () => Effect.void)),
  );
