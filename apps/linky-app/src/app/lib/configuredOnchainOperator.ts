import { envOnchainOperatorNpub } from "../../platform/buildEnv";
import {
  parseOnchainOperator,
  type OnchainOperator,
} from "@linky-fit/linky-core/lib/onchainOperator";

/** The on-chain operator this build knows; null hides on-chain transfers. */
export const onchainOperator: OnchainOperator | null = parseOnchainOperator(
  envOnchainOperatorNpub,
);
