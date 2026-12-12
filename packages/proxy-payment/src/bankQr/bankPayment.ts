import * as bs from "bysquare/pay";

type Fields = Record<string, string>;
type EmvTag = readonly [string, string];
type Tags = readonly EmvTag[];
type RawVal = number | string | null | undefined;
export type DomesticBankAccountCountry = "CZ" | "SK";

const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const BIC_RE = /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;
const AMT_RE = /^\d+(\.\d{1,2})?$/;
const BS_RE = /^[0-9A-V]{16,4096}$/;
const PAYME_SYM = /^\/VS(\d{0,10})\/SS(\d{0,10})\/KS(\d{0,4})$/i;
const PIX_GUI = "br.gov.bcb.pix";
const BLANK_PIX =
  "00020126180014br.gov.bcb.pix5204000053039865802BR62070503***6304545A";
const MOD11 = [6, 3, 7, 9, 10, 5, 8, 4, 2, 1];
const UTF8 = new TextEncoder();
const SYM = ["X-VS", "X-SS", "X-KS"] as const;
const S = ["RN", "ACC", "BIC", "RF", ...SYM, "MSG", "DT"] as const;
const EDITABLE = {
  bysquare: S,
  epc: ["RN", "ACC", "BIC", "RF", "MSG"] as const,
  payme: ["RN", "ACC", "RF", ...SYM, "MSG", "DT"] as const,
  pix: ["RN", "CITY", "ACC", "RF", "MSG"] as const,
  spd: S,
};
const BS_KEYS = "DT MSG RF X-KS X-SS X-VS".split(" ");
const BS_PROPS = [
  "paymentDueDate",
  "paymentNote",
  "originatorsReferenceInformation",
  "constantSymbol",
  "specificSymbol",
  "variableSymbol",
] as const;

export type BankPaymentFormat = keyof typeof EDITABLE;
export type BankPaymentFieldKey =
  | "AM"
  | (typeof EDITABLE)[BankPaymentFormat][number];
export type BankPayment = {
  fields: Fields;
  format: BankPaymentFormat;
  payload: string;
};
export const BANK_PAYMENT_OFFER_CURRENCIES = ["CZK", "EUR", "BRL"] as const;
export type BankPaymentOfferCurrency =
  (typeof BANK_PAYMENT_OFFER_CURRENCIES)[number];
type Cur = BankPaymentOfferCurrency;
type SpdPay = BankPayment & { format: "spd" };

function fail(code: string): never {
  throw new Error(code);
}
function err(k: string): never {
  fail(`bank-payment-invalid-${k}`);
}
const compact = (s: string) => s.replace(/\s/g, "");
const linesOf = (s: string) => s.replace(/\r\n/g, "\n").split("\n");
const isEpc = (s: string) => /^BCD\r?\n/.test(s);
const normIban = (v: string) => compact(v).toUpperCase();
// ISO 7064 mod 97-10 over rearranged IBAN (A=10..Z=35).
const ibanRem = (iban: string) =>
  [...(iban.slice(4) + iban.slice(0, 4))].reduce((r, ch) => {
    const c = ch.charCodeAt(0);
    return c >= 65 ? (r * 100 + c - 55) % 97 : (r * 10 + c - 48) % 97;
  }, 0);
export const isValidIban = (v: string) =>
  IBAN_RE.test(normIban(v)) && ibanRem(normIban(v)) === 1;
export const isValidBic = (v: string) => BIC_RE.test(normIban(v));
const mod11 = (d: string) =>
  MOD11.reduce((s, w, i) => s + +d.padStart(10, "0")[i]! * w, 0) % 11 === 0;
const domCountry = (iban: string): DomesticBankAccountCountry | null => {
  const c = normIban(iban).slice(0, 2);
  return c === "CZ" || c === "SK" ? c : null;
};
export const formatDomesticBankAccount = (iban: string) => {
  const n = normIban(iban);
  if (!domCountry(n) || !/^[A-Z]{2}\d{22}$/.test(n)) return null;
  const p = n.slice(8, 14).replace(/^0+/, "");
  return `${p ? `${p}-` : ""}${n.slice(14).replace(/^0+/, "")}/${n.slice(4, 8)}`;
};
const parseDom = (v: string, country: DomesticBankAccountCountry) => {
  const m = /^(?:(\d{1,6})-)?(\d{1,10})\/(\d{4})$/.exec(compact(v));
  if (!m) return null;
  const [, pre = "", num = "", bank = ""] = m;
  if (!mod11(pre) || !mod11(num)) return null;
  const bban = `${bank}${pre.padStart(6, "0")}${num.padStart(10, "0")}`;
  const chk = String(98 - ibanRem(`${country}00${bban}`)).padStart(2, "0");
  return `${country}${chk}${bban}`;
};
const normAccount = (v: string, c: DomesticBankAccountCountry) => {
  const s = compact(v);
  if (s.includes("/")) return parseDom(s, c);
  return isValidIban(s) ? s.toUpperCase() : null;
};

type NonSpd = Exclude<BankPaymentFormat, "spd">;
const zipPay = (format: NonSpd, payload: string, ks: string, vs: RawVal[]) => {
  const fields: Fields = {};
  ks.split(" ").forEach((k, i) => {
    const n = String(vs[i] ?? "").trim();
    if (n) fields[k] = n;
  });
  if (!fields["ACC"]) fail("spd-missing-account");
  return { fields, format, payload };
};
const safeDecode = (v: string) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};
export const parseSpdPayment = (input: string): SpdPay => {
  const payload = input.trim();
  const parts = payload.split("*").filter(Boolean);
  if (parts[0] !== "SPD") fail("spd-not-spd");
  const fields: Fields = {};
  for (const part of parts.slice(2)) {
    const i = part.indexOf(":");
    if (i > 0)
      fields[part.slice(0, i).toUpperCase()] = safeDecode(part.slice(i + 1));
  }
  const [iban = "", bic = ""] = (fields["ACC"] ?? "").split("+");
  if (iban.trim()) fields["ACC"] = iban.trim();
  else delete fields["ACC"];
  if (bic.trim() && !fields["BIC"]) fields["BIC"] = bic.trim();
  if (!fields["ACC"]) fail("spd-missing-account");
  return { fields, format: "spd", payload };
};
const parseEpc = (p: string) => {
  const l = linesOf(p);
  if (l[0] !== "BCD" || !/^00[12]$/.test(l[1] ?? "") || l[3] !== "SCT")
    err("epc");
  const acc = normIban(l[6] ?? "");
  if (!IBAN_RE.test(acc)) fail("spd-missing-account");
  const s = (l[7] ?? "").trim().toUpperCase();
  const am = /^EUR(\d+(?:\.\d{1,2})?)?$/.exec(s) ?? err("epc-amount");
  const v = [acc, am[1], l[4], "EUR", l[10], l[9], l[5]];
  return zipPay("epc", p, "ACC AM BIC CC MSG RF RN", v);
};
const decodeOrder = (p: string) => {
  const model = bs.decode(p);
  const payment = model.payments[0];
  if (!payment || payment.type !== bs.PaymentOptions.PaymentOrder)
    fail("bank-payment-unsupported-bysquare-type");
  return { model, payment };
};
const parseBs = (p: string) => {
  if (!BS_RE.test(p)) err("bysquare");
  const { payment: m } = decodeOrder(p);
  const a = m.bankAccounts[0];
  const h = [a?.iban, m.amount, a?.bic, m.currencyCode, m.beneficiary.name];
  const v = [...h, ...BS_PROPS.map((k) => m[k])];
  return zipPay("bysquare", p, "ACC AM BIC CC RN DT MSG RF X-KS X-SS X-VS", v);
};
const paymeUrl = (s: string) => {
  try {
    const u = new URL(s);
    const v1 = u.pathname === "/" && u.searchParams.get("V") === "1";
    const ok =
      /^https?:$/i.test(u.protocol) && /^(www\.)?payme\.sk$/.test(u.hostname);
    return ok && (/^\/2\/[meqp]\/PME\/?$/i.test(u.pathname) || v1) ? u : null;
  } catch {
    return null;
  }
};
const parsePayme = (p: string) => {
  const url = paymeUrl(p) ?? err("payme");
  const a: Fields = {};
  for (const [k, v] of url.searchParams) a[k.toUpperCase()] = v;
  const acc = normIban(a["IBAN"] ?? "");
  if (!IBAN_RE.test(acc)) fail("spd-missing-account");
  const am = (a["AM"] ?? "").trim();
  if (am && !AMT_RE.test(am)) err("amount");
  const ref = (a["PI"] ?? "").trim();
  const sym = PAYME_SYM.exec(ref);
  const cc = (a["CC"] ?? "").trim().toUpperCase() || "EUR";
  const h = [acc, am, cc, a["DT"], a["MSG"], sym ? "" : ref, a["CN"]];
  const v = [...h, sym?.[3], sym?.[2], sym?.[1]];
  return zipPay("payme", p, "ACC AM CC DT MSG RF RN X-KS X-SS X-VS", v);
};
const parseEmv = (s: string): EmvTag[] | null => {
  const tags: EmvTag[] = [];
  for (let i = 0; i < s.length; ) {
    const h = s.slice(i, i + 4);
    if (!/^\d{4}$/.test(h)) return null;
    const len = +h.slice(2);
    const val = s.slice(i + 4, (i += 4 + len));
    if (val.length !== len) return null;
    tags.push([h.slice(0, 2), val]);
  }
  return tags;
};
const emvTag = (t: Tags, id: string) => t.find((x) => x[0] === id)?.[1];
const subEmv = (t: Tags, id: string) => parseEmv(emvTag(t, id) ?? "") ?? [];
const serEmv = (t: Tags) =>
  t
    .map(([id, v]) => {
      if (v.length > 99) err("pix");
      return `${id}${String(v.length).padStart(2, "0")}${v}`;
    })
    .join("");
// CRC-16/CCITT-FALSE (0x1021, init 0xFFFF) over UTF-8 bytes per EMV QRCPS.
const crc16 = (text: string) => {
  let c = 0xffff;
  for (const byte of UTF8.encode(text)) {
    c ^= byte << 8;
    for (let b = 0; b < 8; b += 1)
      c = ((c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff) >>> 0;
  }
  return c.toString(16).toUpperCase().padStart(4, "0");
};
const isPix = (s: string) =>
  s.startsWith("000201") && /br\.gov\.bcb\.pix/i.test(s);
const parsePixTags = (p: string) => {
  const tags = isPix(p) ? parseEmv(p) : null;
  const crc = tags?.at(-1);
  if (!tags || crc?.[0] !== "63" || !/^[0-9A-Fa-f]{4}$/.test(crc[1]))
    err("pix");
  if (crc16(p.slice(0, -4)) !== crc[1].toUpperCase()) err("pix-crc");
  const isGui = ([id, v]: EmvTag) =>
    +id >= 26 &&
    +id <= 51 &&
    emvTag(parseEmv(v) ?? [], "00")?.toLowerCase() === PIX_GUI;
  const accTag = tags.find(isGui);
  const acc = accTag ? parseEmv(accTag[1]) : null;
  const bad =
    (emvTag(tags, "53") ?? "986") !== "986" ||
    (emvTag(tags, "58")?.toUpperCase() ?? "BR") !== "BR";
  if (!accTag || !acc || bad) err("pix");
  return { acc, accId: accTag[0], tags };
};
const parsePix = (p: string) => {
  const { acc, tags } = parsePixTags(p);
  const g = (id: string) => emvTag(tags, id);
  const am = g("54") ?? "";
  if (am && !AMT_RE.test(am)) err("amount");
  const rf = emvTag(subEmv(tags, "62"), "05") ?? "";
  const id = emvTag(acc, "25") || emvTag(acc, "01");
  const msg = emvTag(acc, "02");
  const v = [id, am, "BRL", g("60"), msg, rf === "***" ? "" : rf, g("59")];
  return zipPay("pix", p, "ACC AM CC CITY MSG RF RN", v);
};

const parse = (input: string): BankPayment => {
  const p = input.trim();
  if (p.startsWith("SPD*")) return parseSpdPayment(p);
  if (isEpc(p)) return parseEpc(p);
  if (paymeUrl(p)) return parsePayme(p);
  if (isPix(p)) return parsePix(p);
  return BS_RE.test(p) ? parseBs(p) : fail("bank-payment-unsupported");
};
const tryParse = (input: string) => {
  try {
    return parse(input);
  } catch {
    return null;
  }
};
export const isBankPaymentPayload = (input: string) => {
  const p = input.trim();
  const quick = p.startsWith("SPD*") || isEpc(p) || paymeUrl(p) !== null;
  return quick || ((isPix(p) || BS_RE.test(p)) && tryParse(p) !== null);
};
export const isBankPaymentOfferCurrency = (v: string): v is Cur =>
  BANK_PAYMENT_OFFER_CURRENCIES.some((c) => c === v);
export const getBankPaymentOfferCurrency = (input: string) => {
  const c = (tryParse(input)?.fields["CC"] ?? "").toUpperCase();
  return isBankPaymentOfferCurrency(c) ? c : null;
};
export const createBlankBankPayment = (c: Cur): BankPayment =>
  c === "BRL"
    ? { fields: { CC: "BRL" }, format: "pix", payload: BLANK_PIX }
    : { fields: { CC: c }, format: "spd", payload: `SPD*1.0*CC:${c}` };
export const getBankPaymentEditableFieldKeys = (
  f: BankPaymentFormat,
): readonly BankPaymentFieldKey[] => EDITABLE[f];

const PIX_ERR: Record<string, readonly [string, number?]> = {
  CITY: ["city", 15],
  MSG: ["message"],
  RF: ["reference"],
  RN: ["recipient", 25],
};
const normField = (p: BankPayment, key: string, value: string) => {
  const tr = value.trim();
  if (key === "AM") {
    const n = compact(tr).replace(",", ".");
    return n && !AMT_RE.test(n) ? err("amount") : n;
  }
  if (p.format === "pix") {
    if (key === "ACC")
      return tr.length > 77 || /\s/.test(tr) ? err("account") : tr;
    const rule = PIX_ERR[key];
    if (!rule) return tr;
    const t = tr.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!/^[\x20-\x7e]*$/.test(t) || (rule[1] && t.length > rule[1]))
      err(rule[0]);
    if (key === "RF" && t && !/^[A-Za-z0-9]{1,25}$/.test(t)) err(rule[0]);
    return t;
  }
  if (key === "ACC") {
    const c = domCountry(p.fields["ACC"] ?? "") ?? "CZ";
    return tr ? (normAccount(tr, c) ?? err("account")) : "";
  }
  if (key === "BIC") {
    const bic = normIban(tr);
    return bic && !isValidBic(bic) ? err("bic") : bic;
  }
  return tr;
};
const hex = (b: number) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
const encSpd = (v: string) =>
  v.replace(/[^0-9A-Za-z $+\-./:]/gu, (c) =>
    [...UTF8.encode(c)].map(hex).join(""),
  );
const spd = (f: Fields) => {
  const bic = f["BIC"] ? `+${encSpd(f["BIC"])}` : "";
  const body = Object.entries(f).flatMap(([k, v]) =>
    k === "CRC32" || k === "BIC"
      ? []
      : [`${k}:${encSpd(v)}${k === "ACC" ? bic : ""}`],
  );
  return ["SPD", "1.0", ...body].join("*");
};
const epc = (f: Fields, p: string) => {
  const { ACC, AM, BIC, MSG, RF, RN } = f;
  const l = linesOf(p);
  while (l.length < 11) l.push("");
  const v = [BIC, RN, ACC, `EUR${AM ?? ""}`, RF, MSG];
  [4, 5, 6, 7, 9, 10].forEach((n, i) => (l[n] = v[i] ?? ""));
  return l.join("\n");
};
const bysquare = (f: Fields, p: string) => {
  const { model, payment } = decodeOrder(p);
  const { ACC = "", AM, BIC, RN = "" } = f;
  const acc0 = { iban: ACC, ...(BIC ? { bic: BIC } : {}) };
  const next = {
    ...payment,
    bankAccounts: [acc0, ...payment.bankAccounts.slice(1)],
    beneficiary: { ...payment.beneficiary, name: RN },
  };
  delete next.amount;
  if (AM) next.amount = Number(AM);
  BS_PROPS.forEach((prop, i) => {
    delete next[prop];
    const v = f[BS_KEYS[i]!];
    if (v) next[prop] = v;
  });
  return bs.encode({ ...model, payments: [next, ...model.payments.slice(1)] });
};
const payme = (f: Fields, p: string) => {
  const { ACC, AM, CC, DT, MSG, RF, RN } = f;
  const url = paymeUrl(p) ?? err("payme");
  const sym = SYM.map((k) => f[k] ?? "");
  if (sym.some(Boolean) && RF) err("reference");
  const q = new URLSearchParams();
  if (url.searchParams.get("V") === "1") q.set("V", "1");
  const pi = sym.some(Boolean) ? `/VS${sym[0]}/SS${sym[1]}/KS${sym[2]}` : RF;
  const v = [ACC, AM, CC, DT, pi, MSG, RN];
  const ks = "IBAN AM CC DT PI MSG CN".split(" ");
  ks.forEach((k, i) => v[i] && q.set(k, v[i]));
  url.search = q.toString();
  return url.toString();
};
const replaceEmv = (t: Tags, id: string, v: string): EmvTag[] => {
  const kept = t.filter((x) => x[0] !== id);
  if (!v) return kept;
  const i = kept.findIndex((x) => +x[0] > +id);
  kept.splice(i < 0 ? kept.length : i, 0, [id, v]);
  return kept;
};
const pix = (f: Fields, p: string) => {
  const { acc, accId, tags } = parsePixTags(p);
  const { ACC = "", AM, CITY, MSG = "", RF, RN } = f;
  if (!RN) err("recipient");
  if (!CITY) err("city");
  const kId = acc.some((s) => s[0] === "25") ? "25" : "01";
  const a2 = replaceEmv(replaceEmv(acc, kId, ACC), "02", MSG);
  const ext = replaceEmv(subEmv(tags, "62"), "05", RF || "***");
  const v = [serEmv(a2), AM ? (+AM).toFixed(2) : "", RN, CITY, serEmv(ext), ""];
  const ids = [accId, "54", "59", "60", "62", "63"];
  const next = ids.reduce((a, id, i) => replaceEmv(a, id, v[i] ?? ""), tags);
  const body = `${serEmv(next)}6304`;
  return `${body}${crc16(body)}`;
};
const SER = { bysquare, epc, payme, pix, spd };
export const updateBankPaymentFields = (p: BankPayment, edits: Fields) => {
  const fields = { ...p.fields };
  for (const [k, v] of Object.entries(edits)) {
    const n = normField(p, k, v);
    if (n) fields[k] = n;
    else delete fields[k];
  }
  return parse(SER[p.format](fields, p.payload));
};

export {
  domCountry as getDomesticBankAccountCountry,
  normAccount as normalizeBankAccountInput,
  normIban as normalizeIban,
  parse as parseBankPayment,
  parseDom as parseDomesticBankAccount,
  tryParse as tryParseBankPayment,
};
