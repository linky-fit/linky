import { parseMintUrl } from "@linky-fit/linkshu";
import { readField } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import { safeLocalStorageKeys } from "./browserStorage.web";

const DONE = "linky.linkshu_storage_migration_v1";
const L_CTR = "linky.cashu.detCounter.v1:";
const L_CUR = "linky.cashu.restoreCursor.v1:";
const L_SEEN = "linky.cashu.seenMints.v1.";
const L_TOP = "linky.local.pendingTopupQuote.v1";
const L_AUTO = "linky.local.pendingAutoswapClaim.v1";
const DEL = [
  "linky.cashu.detCounterLock.v1",
  "linky.topup.claimed.v1",
  "linky.autoswap.claimed.v1",
  "linky.topup.claimLock.v1",
];
const LS = "linky.linkshu.value.linkshu.";

const segs = (k: string, p: string): [string, string, string] | null => {
  const s = k.slice(p.length).split(":");
  return s.length === 3 &&
    s[0] !== undefined &&
    s[1] !== undefined &&
    s[2] !== undefined
    ? [s[0], s[1], s[2]]
    : null;
};
const parseJson = (raw: string | null): unknown => {
  try {
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export const migrateLegacyCashuLocalState = (): void => {
  try {
    if (localStorage.getItem(DONE) === "1") return;
    const keys = safeLocalStorageKeys();
    const best = new Map<string, { ctr: boolean; val: number; ks: string }>();
    for (const k of keys) {
      const ctr = k.startsWith(L_CTR);
      const s = ctr
        ? segs(k, L_CTR)
        : k.startsWith(L_CUR)
          ? segs(k, L_CUR)
          : null;
      if (!s) continue;
      const scope = `${s[0]}.${s[1]}`;
      const val = Number(localStorage.getItem(k)) || 0;
      const cur = best.get(scope);
      if (!cur || (cur.ctr !== ctr ? ctr : val > cur.val))
        best.set(scope, { ctr, val, ks: decodeURIComponent(s[2]) });
    }
    const writePending = (
      v: unknown,
      suffix: string,
      extra: (m: string) => Record<string, unknown>,
    ) => {
      const mint = parseMintUrl(
        asNonEmptyString(readField(v, "mintUrl")) ?? "",
      );
      const quoteId = asNonEmptyString(readField(v, "quote"));
      const invoice = asNonEmptyString(readField(v, "invoice"));
      const amount = readField(v, "amount");
      const ms = readField(v, "createdAtMs");
      const createdAt =
        typeof ms === "number" && Number.isFinite(ms)
          ? Math.floor(ms / 1000)
          : 0;
      if (
        !mint ||
        !quoteId ||
        !invoice?.toLowerCase().startsWith("ln") ||
        typeof amount !== "number" ||
        !Number.isInteger(amount) ||
        amount <= 0 ||
        createdAt <= 0
      )
        return;
      const unit = asNonEmptyString(readField(v, "unit")) ?? "sat";
      const target = `${LS}${suffix}${encodeURIComponent(mint)}.${encodeURIComponent(quoteId)}`;
      if (localStorage.getItem(target) !== null) return;
      const ks =
        best.get(`${encodeURIComponent(mint)}.${encodeURIComponent(unit)}`)
          ?.ks ?? "00";
      localStorage.setItem(
        target,
        JSON.stringify({
          quoteId,
          mint,
          unit,
          keysetId: ks,
          amount,
          invoice,
          ...extra(mint),
          createdAt,
          mintCounter: null,
        }),
      );
    };
    const copyScoped = (k: string, from: string, to: string) => {
      const s = segs(k, from);
      const v = s ? localStorage.getItem(k) : null;
      if (s && v !== null) {
        const target = `${LS}${to}${s.join(".")}`;
        if (localStorage.getItem(target) === null)
          localStorage.setItem(target, v);
      }
      localStorage.removeItem(k);
    };
    for (const k of keys) {
      if (k.startsWith(L_CTR)) copyScoped(k, L_CTR, "detCounter.");
      else if (k.startsWith(L_CUR)) copyScoped(k, L_CUR, "restoreCursor.");
      else if (k.startsWith(L_SEEN)) {
        const arr = parseJson(localStorage.getItem(k));
        if (Array.isArray(arr))
          for (const e of arr) {
            const m = typeof e === "string" ? parseMintUrl(e) : null;
            const target = m ? `${LS}seenMints.${encodeURIComponent(m)}` : null;
            if (m && target && localStorage.getItem(target) === null)
              localStorage.setItem(target, m);
          }
      } else if (k.startsWith(L_TOP)) {
        writePending(
          parseJson(localStorage.getItem(k)),
          "pendingTopup.",
          () => ({ expiresAt: null }),
        );
        localStorage.removeItem(k);
      } else if (k.startsWith(L_AUTO)) {
        const arr = parseJson(localStorage.getItem(k));
        if (Array.isArray(arr))
          for (const e of arr)
            writePending(e, "pendingAutoswapClaim.", (m) => ({
              sourceMint: m,
            }));
        localStorage.removeItem(k);
      } else if (DEL.some((p) => k.startsWith(p))) localStorage.removeItem(k);
    }
    localStorage.setItem(DONE, "1");
  } catch {
    // Retry next launch.
  }
};
