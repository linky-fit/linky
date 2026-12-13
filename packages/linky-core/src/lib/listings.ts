import * as LSTR from "@linky-fit/linkstr";
import type { ListingRecord } from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { Translate } from "../i18n/index";
import * as DA from "../utils/displayAmounts";
export const LISTING_SIDES = [
  "offer",
  "want",
] as const satisfies ReadonlyArray<LSTR.ListingSide>;
const SAT = LSTR.LISTING_SAT_CURRENCY;
const BTC = "BTC";
const decL = Schema.decodeUnknownOption(LSTR.Listing);
const decJ = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
export const encodeListingImage = Schema.encodeSync(
  Schema.fromJsonString(LSTR.PrivateImage),
);
export const listingOfRecord = (r: ListingRecord): LSTR.Listing | null => {
  const img = r.image === null ? Option.none() : decJ(r.image);
  return Option.getOrNull(
    decL({
      id: r.id,
      side: r.side,
      title: r.title,
      amount: r.amount,
      currency: r.currency,
      unit: r.unit,
      ...(r.priceByAgreement === true ? { priceByAgreement: true } : {}),
      ...(r.description === null ? {} : { description: r.description }),
      ...(Option.isSome(img) ? { image: img.value } : {}),
    }),
  );
};
const byKey = (a: LSTR.SharedListing, b: LSTR.SharedListing) =>
  `${a.author}:${a.listing.id}`.localeCompare(`${b.author}:${b.listing.id}`);
export const listingsPublishFingerprint = (p: {
  readonly draft: LSTR.ListingsDraft;
  readonly relays: ReadonlyArray<LSTR.RelayUrl>;
  readonly refreshPeriod: number;
}): string => {
  const doc = p.draft.document;
  const draft = new LSTR.ListingsDraft({
    ...p.draft,
    recipients: [...p.draft.recipients].sort(),
    document: new LSTR.ListingsDocument({
      ...doc,
      ...(doc.passedOn ? { passedOn: [...doc.passedOn].sort(byKey) } : {}),
    }),
  });
  return JSON.stringify({
    draft: Schema.encodeSync(LSTR.ListingsDraft)(draft),
    relays: [...p.relays].sort(),
    refreshPeriod: p.refreshPeriod,
  });
};
const unitOf = (c: DA.DisplayCurrency): string | null =>
  c === "hidden"
    ? null
    : c === "btc"
      ? BTC
      : c === "sat"
        ? SAT
        : c.toUpperCase();
export const listingWireCurrency = (u: string): string => (u === BTC ? SAT : u);
export const listingPriceUnits = (
  allowed: ReadonlyArray<DA.DisplayCurrency>,
): ReadonlyArray<string> => {
  const us = DA.DISPLAY_CURRENCIES.flatMap((c) => {
    const u = unitOf(c);
    return allowed.includes(c) && u !== null ? [u] : [];
  });
  return us.length ? us : [SAT];
};
export const defaultListingUnit = (
  c: DA.DisplayCurrency,
  us: ReadonlyArray<string>,
): string => {
  const u = unitOf(c);
  return u !== null && us.includes(u) ? u : (us[0] ?? SAT);
};
const satsToBtc = (s: string): string => {
  const d = s.padStart(9, "0");
  const f = d.slice(-8).replace(/0+$/, "");
  return f ? `${d.slice(0, -8)}.${f}` : d.slice(0, -8);
};
export const listingPriceInput = (
  amount: string,
  currency: string,
  units: ReadonlyArray<string>,
) =>
  currency === SAT && !units.includes(SAT) && units.includes(BTC)
    ? { amount: satsToBtc(amount), unit: BTC }
    : { amount, unit: currency };
export const listingCurrencyLabel = (cur: string, lang: string): string => {
  if (cur === SAT) return DA.getDisplayUnitLabel("sat", lang);
  if (cur === BTC) return DA.getDisplayUnitLabel("btc", lang);
  const d = DA.parseDisplayCurrency(cur);
  return d !== null && DA.isFiatDisplayCurrency(d)
    ? DA.getDisplayUnitLabel(d, lang)
    : cur;
};
export const listingFractionDigits = (c: string): number =>
  c === SAT ? 0 : c === BTC ? 8 : 2;
export const filterListingAmountInput = (inp: string, cur: string): string => {
  const max = listingFractionDigits(cur);
  let out = "";
  let frac: number | null = null;
  for (const ch of inp) {
    if (/\d/.test(ch)) {
      if (frac === null || frac < max) {
        out += ch;
        if (frac !== null) frac += 1;
      }
    } else if (ch === "." || ch === ",") {
      if (frac !== null || max === 0) break;
      out += ch;
      frac = 0;
    }
  }
  return out;
};
export const normalizeListingAmount = (
  inp: string,
  cur: string,
): string | null => {
  const t = inp
    .trim()
    .replace(",", ".")
    .replace(/\s+/g, "")
    .replace(/^0+(?=\d)/, "");
  if (cur === BTC) {
    const m = /^(\d{1,4})(?:\.(\d{1,8}))?$/.exec(t);
    return m
      ? String(Number(m[1]) * 1e8 + Number((m[2] ?? "").padEnd(8, "0")))
      : null;
  }
  return (cur === SAT ? /^\d{1,12}$/ : /^\d{1,12}(\.\d{1,2})?$/).test(t)
    ? t
    : null;
};
const fmts = new Map<string, Intl.NumberFormat>();
const fmtCur = (amt: string, cur: string, lang: string): string => {
  const d = amt.includes(".") ? 2 : 0;
  const k = `${lang}:${d}`;
  let f = fmts.get(k);
  if (!f)
    fmts.set(
      k,
      (f = new Intl.NumberFormat(lang, {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })),
    );
  return `${f.format(Number(amt))} ${listingCurrencyLabel(cur, lang)}`;
};
export const listingPriceFollowsDisplayUnit = (
  l: Pick<LSTR.Listing, "amount" | "currency" | "priceByAgreement">,
): boolean => {
  if (LSTR.listingPriceKind(l) !== "amount") return false;
  if (l.currency === SAT) return true;
  const c = DA.parseDisplayCurrency(l.currency);
  return c !== null && DA.isFiatDisplayCurrency(c);
};
export const formatListingPrice = (
  l: Pick<LSTR.Listing, "amount" | "currency" | "priceByAgreement">,
  opts: DA.DisplayAmountOptions,
  t: Translate,
): string => {
  const kind = LSTR.listingPriceKind(l);
  if (kind === "free") return t("listingPriceFree");
  if (kind === "by-agreement") return t("listingPriceByAgreement");
  const c = l.currency === SAT ? "sat" : DA.parseDisplayCurrency(l.currency);
  if (c === "sat") return DA.formatDisplayAmountText(Number(l.amount), opts);
  if (
    !c ||
    !DA.isFiatDisplayCurrency(c) ||
    c === opts.displayCurrency ||
    opts.fiatRates === null
  )
    return fmtCur(l.amount, l.currency, opts.lang ?? "en");
  const sat = DA.convertFiatToSat(Number(l.amount), c, opts.fiatRates);
  const txt = DA.formatDisplayAmountText(sat, opts);
  return txt.startsWith("~") || opts.displayCurrency === "hidden"
    ? txt
    : `~${txt}`;
};
