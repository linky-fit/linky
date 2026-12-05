import { sleep } from "@linky-fit/linky-core/utils/time";
import { e2eIdentitySwitchPauseMs } from "../platform/config";

/** Waits on either side of an identity switch's nsec write in an e2e build that asks for it; resolves at once otherwise. */
export const identitySwitchPause = (): Promise<void> =>
  e2eIdentitySwitchPauseMs > 0
    ? sleep(e2eIdentitySwitchPauseMs)
    : Promise.resolve();
