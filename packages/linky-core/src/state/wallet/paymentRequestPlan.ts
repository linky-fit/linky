import {
  mintMoveCovers,
  rankSendMints,
  type MintUrl,
  type WalletBalances,
} from "@linky-fit/linkshu";
import { isSpellingOf } from "../../lib/mintSpelling";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import { tag } from "../platform";
import { planDefaultMintMove } from "./moveFunds";
type MintBalance = Readonly<{ mint: MintUrl; amount: number }>;
export type PaymentRequestMintPlan =
  | Readonly<{ _tag: "Direct"; mint: MintUrl; methodFee: number }>
  | Readonly<{
      _tag: "NeedsMintMove";
      fromMint: MintUrl;
      toMint: MintUrl;
      amountSat: number;
    }>
  | Readonly<{
      _tag: "Lightning";
      targetMint: string;
      addsMint: boolean;
      sources: readonly MintBalance[];
    }>
  | Readonly<{ _tag: "Insufficient" }>;
export interface PlanPaymentRequestMintArgs {
  readonly amount: number;
  readonly acceptedMints: readonly string[];
  readonly mintsAdvisory?: boolean;
  readonly outsideMintFee?: number;
  readonly allowTestMints: boolean;
  readonly balances: WalletBalances;
  readonly defaultMint: string | null;
  readonly mainMintUrl: string;
  readonly userMints: readonly string[];
  readonly sendFee?: (mint: MintUrl, amount: number) => number;
  readonly isUnreachable?: (mint: MintUrl) => boolean;
}
export const planPaymentRequestMint = ({
  amount,
  acceptedMints,
  mintsAdvisory = false,
  outsideMintFee = 0,
  allowTestMints,
  balances,
  defaultMint,
  mainMintUrl,
  userMints,
  sendFee = () => 0,
  isUnreachable = () => false,
}: PlanPaymentRequestMintArgs): PaymentRequestMintPlan => {
  if (!Number.isFinite(amount) || amount <= 0) return tag("Insufficient");
  const anyMint = acceptedMints.length === 0;
  const accepted = [
    ...new Set(
      acceptedMints
        .map(normalizeMintUrl)
        .filter((m) => m && !isHiddenTestMint(m, allowTestMints)),
    ),
  ];
  const isAccepted = (m: string) =>
    anyMint || accepted.includes(normalizeMintUrl(m));
  const visible = balances.perMint.filter(
    (e) => !isHiddenTestMint(e.mint, allowTestMints),
  );
  const directFrom = (entries: readonly MintBalance[], methodFee: number) =>
    rankSendMints({
      balances: entries.filter(
        (e) => e.amount >= amount + methodFee + sendFee(e.mint, amount),
      ),
      amount,
      isPreferredMint: isSpellingOf(defaultMint),
    }).map((mint) => ({ _tag: "Direct", mint, methodFee }) as const);
  const directs = [
    ...directFrom(
      visible.filter((e) => isAccepted(e.mint)),
      anyMint ? outsideMintFee : 0,
    ),
    ...(mintsAdvisory
      ? directFrom(
          visible.filter((e) => !isAccepted(e.mint)),
          outsideMintFee,
        )
      : []),
  ];
  const direct = directs.find((p) => !isUnreachable(p.mint)) ?? directs[0];
  if (direct !== undefined) return direct;
  const move = planDefaultMintMove(visible, defaultMint, mainMintUrl);
  const spendable = Math.max(0, ...visible.map((e) => e.amount));
  if (
    move !== null &&
    isAccepted(move.toMint) &&
    !isHiddenTestMint(move.toMint, allowTestMints) &&
    mintMoveCovers({ plan: move, amount, spendable })
  )
    return {
      _tag: "NeedsMintMove",
      fromMint: move.fromMint,
      toMint: move.toMint,
      amountSat: amount,
    };
  const known = userMints.map(normalizeMintUrl);
  const targetMint =
    known.find((m) => accepted.includes(m)) ?? accepted[0] ?? null;
  if (targetMint === null) return tag("Insufficient");
  const sources = visible
    .filter((e) => e.amount > amount && normalizeMintUrl(e.mint) !== targetMint)
    .sort((a, b) => a.amount - b.amount);
  return sources.length === 0
    ? tag("Insufficient")
    : {
        _tag: "Lightning",
        targetMint,
        addsMint: !known.includes(targetMint),
        sources,
      };
};
// NUT-02 send + recipient redemption fee allowance (~1 proof per bit + 1 fee proof, twice).
export const sendFeeAllowance = (ppk: number | null, amount: number): number =>
  ppk === null || ppk <= 0
    ? 0
    : 2 * Math.ceil((ppk * (Math.trunc(amount).toString(2).length + 1)) / 1000);
