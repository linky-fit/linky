import {
  buildBip321PaymentUri,
  encodeNostrPaymentRequest,
  PaymentRequestId,
} from "@linky-fit/linkshu";
import type { IconName, KeypadKey, Tone } from "@linky-fit/ui";
import { decode, nprofileEncode } from "nostr-tools/nip19";
import { createContext, useContext } from "react";
import { siteConfig } from "../config";
import type { Translate } from "../copy";

export type PaymentMethod = "bank" | "lightning" | "cashu";
export type PaymentStatus = "pending" | "paid" | "cancelled";
export type WithdrawalKind = "linky" | "lightning";

export interface DemoPayment {
  readonly id: string;
  readonly amountHalere: number;
  readonly tipHalere: number | null;
  readonly method: PaymentMethod | null;
  readonly status: PaymentStatus;
  readonly vs: string;
  readonly sats: number | null;
  readonly payer: string | null;
  readonly createdAt: Date;
  readonly paidAt: Date | null;
}

export interface DemoState {
  readonly payments: readonly DemoPayment[];
  readonly offerTips: boolean;
  readonly balanceSats: number;
  readonly czkPerBtc: number;
  readonly requestPayment: (a: number, tip: number | null) => DemoPayment;
  readonly settle: (id: string, m: "bank" | "lightning") => void;
  readonly cancel: (id: string) => void;
  readonly withdraw: (sats: number) => void;
  readonly setOfferTips: (offer: boolean) => void;
}

export const DEMO_ACCOUNT = {
  display: "283078181/0600",
  iban: "CZ5606000000000283078181",
};
export const statusTones: Record<PaymentStatus, Tone> = {
  pending: "warning",
  paid: "accent",
  cancelled: "neutral",
};
const ICONS: Record<PaymentMethod, IconName> = {
  bank: "Landmark",
  lightning: "Zap",
  cashu: "Bitcoin",
};

const cs = "cs-CZ";
export const fmt = (n: number, d = 0) =>
  n.toLocaleString(cs, { minimumFractionDigits: d, maximumFractionDigits: d });
export const formatCrowns = (h: number) => fmt(h / 100, h % 100 ? 2 : 0);
export const czk = (t: Translate, h: number) =>
  `${formatCrowns(h)} ${t("czk")}`;
export const halereToSats = (h: number, rate = 2_000_000) =>
  Math.ceil((h * 1_000_000) / rate);
export const satsToHalere = (sats: number, rate = 2_000_000) =>
  Math.round((sats * rate) / 1_000_000);

export const typedHalere = (s: string) => {
  const [w = "", f = ""] = s.split(",");
  return Number(w || "0") * 100 + Number(f.padEnd(2, "0"));
};
export const pressKey = (s: string, k: KeypadKey) => {
  if (k === "C") return "";
  if (k === "⌫") return s.slice(0, -1);
  if (k === ".") return s.includes(",") ? s : `${s || "0"},`;
  if ((s.split(",")[1]?.length ?? 0) >= 2) return s;
  const next = s === "0" ? k : `${s}${k}`;
  return typedHalere(next) <= 100_000_000 ? next : s;
};
export const formatTyped = (s: string) => {
  const [w = "", f] = s.split(",");
  const g = (w || "0").replace(/\B(?=(\d{3})+(?!\d))/gu, "\u00A0");
  return f === undefined ? g : `${g},${f}`;
};

export const paymentIcon = (p: DemoPayment): IconName =>
  p.method ? ICONS[p.method] : "QrCode";
const methodLabel = (t: Translate, p: DemoPayment) =>
  !p.method ? t("qrShown") : p.method === "bank" ? t("bank") : "Bitcoin";
export const rowDesc = (t: Translate, p: DemoPayment) => {
  const base = `${p.createdAt.toLocaleTimeString(cs, { hour: "2-digit", minute: "2-digit" })} · ${methodLabel(t, p)}`;
  return p.tipHalere ? `${base} · ${t("tipped", czk(t, p.tipHalere))}` : base;
};

const dayStart = (d: Date) => new Date(d).setHours(0, 0, 0, 0);
export const groupByDay = (payments: readonly DemoPayment[]) => {
  const map = new Map<number, DemoPayment[]>();
  for (const p of payments) {
    const k = dayStart(p.createdAt);
    map.set(k, [...(map.get(k) ?? []), p]);
  }
  return [...map]
    .sort(([a], [b]) => b - a)
    .map(([startMs, list]) => ({
      startMs,
      paidTotal: list.reduce(
        (s, p) => s + (p.status === "paid" ? p.amountHalere : 0),
        0,
      ),
      payments: list.sort((a, b) => +b.createdAt - +a.createdAt),
    }));
};
export const dayTitle = (t: Translate, ms: number) => {
  const today = dayStart(new Date());
  return ms === today
    ? t("today")
    : ms === today - 86_400_000
      ? t("yesterday")
      : new Date(ms).toLocaleDateString(cs, {
          weekday: "long",
          day: "numeric",
          month: "long",
        });
};

export const demoSpd = (h: number, vs: string, msg: string) =>
  `SPD*1.0*ACC:${DEMO_ACCOUNT.iban}*AM:${(h / 100).toFixed(2)}*CC:CZK*X-VS:${vs}*MSG:${msg}`;

export const demoBitcoinQr = (sats: number, id: string) => {
  const dec = decode(siteConfig.supportNpub);
  if (dec.type !== "npub") return `lightning:${siteConfig.supportNpub}`;
  const creq = encodeNostrPaymentRequest({
    amount: sats,
    mintUrls: [],
    recipientNprofile: nprofileEncode({
      pubkey: dec.data,
      relays: [...siteConfig.supportRelays],
    }),
    requestId: PaymentRequestId.make(id),
  });
  return buildBip321PaymentUri({ creq }) ?? creq;
};

export const makePayment = (
  amountHalere: number,
  tipHalere: number | null,
  overrides: Partial<DemoPayment> = {},
): DemoPayment => ({
  id: crypto.randomUUID(),
  amountHalere,
  tipHalere,
  vs: String(1_000_000_000 + Math.floor(Math.random() * 9_000_000_000)),
  method: null,
  status: "pending",
  sats: null,
  payer: null,
  createdAt: new Date(),
  paidAt: null,
  ...overrides,
});

const SEED = [
  [6, 11_000, "cashu", "paid", "4820130611", 1_000, "Jana Nováková"],
  [14, 8_900, "bank", "paid", "4820130598"],
  [63, 4_200, null, "cancelled", "4820130532"],
  [1560, 24_900, "lightning", "paid", "4820130551", 2_000],
] as const;

export const seedPayments = (nowMs: number) =>
  SEED.map(([mins, amt, method, status, vs, tip, payer], i) => {
    const createdAt = new Date(nowMs - mins * 60_000);
    const paid = status === "paid";
    return makePayment(amt, tip ?? null, {
      id: `p${i + 1}`,
      method,
      status,
      vs,
      sats: paid && method && method !== "bank" ? halereToSats(amt) : null,
      payer: payer ?? null,
      createdAt,
      paidAt: paid ? new Date(+createdAt + 40_000) : null,
    });
  });

const fmtDt = (d: Date) =>
  d.toLocaleString(cs, { dateStyle: "medium", timeStyle: "short" });
export const paymentDetails = (t: Translate, p: DemoPayment) =>
  (
    [
      p.tipHalere !== null && [t("tip"), czk(t, p.tipHalere)],
      p.method !== null && [t("method"), methodLabel(t, p)],
      p.sats !== null && [t("inBtc"), `${fmt(p.sats)} sat`],
      [t("vs"), p.vs],
      [t("created"), fmtDt(p.createdAt)],
      p.paidAt !== null && [t("paid"), fmtDt(p.paidAt)],
    ] as const
  ).filter((d): d is readonly [string, string] => d !== false);

export const DemoContext = createContext<DemoState | undefined>(undefined);
export const useDemo = () => {
  const d = useContext(DemoContext);
  if (!d) throw new Error("useDemo needs a DemoProvider");
  return d;
};
