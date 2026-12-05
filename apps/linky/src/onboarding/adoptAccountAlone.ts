import { adoptAccount } from "@linky-fit/linky-core/lib/accountSetup";
import type {
  IdentitySecretsWrite,
  PlatformPorts,
} from "@linky-fit/linky-core/platform/ports";
import { withTabLock } from "../platform/tabLock";

const ADOPT_ACCOUNT_LOCK = "linky.adoptAccount";

/** `adoptAccount` in one tab at a time: two at once would each roll back the other's secrets. */
export const adoptAccountAlone = (
  ports: Pick<PlatformPorts, "secrets" | "kv">,
  secrets: IdentitySecretsWrite,
  restored: boolean,
) =>
  withTabLock(ADOPT_ACCOUNT_LOCK, () =>
    adoptAccount(ports, secrets, { restored }),
  );
