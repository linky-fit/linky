import type { OwnerId } from "@linky-fit/linksync";
import * as E from "@linky-fit/linksync/evolu";
import { Atom, type AtomRegistry } from "effect/reactivity";
import {
  diag,
  diagnosticsEnabled,
  msSince,
} from "../../diagnostics/diagnosticsLog";
import {
  diagnoseEvolu,
  watchEvoluSync,
} from "../../diagnostics/evoluDiagnostics";
import { loadRecommendedRelays } from "../../utils/recommendedRelays";
import { keep, platformAtom } from "../platform";
import { reportLinkyEvoluEvent } from "./evoluInspector";
import { sessionAtom, sessionSecrets } from "./session";
export const evoluRelaySettingsAtom = Atom.keepAlive(
  Atom.make((get) => {
    const { kv, config } = get.once(platformAtom);
    return E.makeEvoluRelaySettings(kv, {
      envDefaults: config.evoluRelayDefaults,
      recommended: loadRecommendedRelays(kv, config.recommendedRelays).evolu,
      hasStoredAccount:
        sessionSecrets(get.once(sessionAtom))?.appMnemonic != null,
      onEvent: reportLinkyEvoluEvent,
    });
  }),
);
export interface OpenedEvolu {
  readonly evolu: E.LinkyEvolu;
  readonly run: E.EvoluRun;
  readonly hasEvoluRelay: boolean;
  readonly memoryOnly: boolean;
  readonly onOwnerDeleted: (listener: (ownerId: OwnerId) => void) => () => void;
}
export const evoluAtom = keep<OpenedEvolu | null>(null);
export class AppMnemonicUnreadable extends Error {
  override readonly name = "AppMnemonicUnreadable";
  constructor() {
    super("Secure storage did not return the account key; reload to retry");
  }
}
export const openSessionEvolu = async (
  reg: AtomRegistry.AtomRegistry,
  run: E.EvoluRun,
  { memoryOnly }: { readonly memoryOnly: boolean },
): Promise<OpenedEvolu> => {
  const session = reg.get(sessionAtom);
  const secrets = sessionSecrets(session);
  if (secrets === null) throw new Error("Only a signed-in session opens Evolu");
  if (
    session._tag === "SignedIn" &&
    session.degraded &&
    session.unreadable.has("appMnemonic")
  )
    throw new AppMnemonicUnreadable();
  const relayUrls = reg.get(evoluRelaySettingsAtom).activeUrls();
  const hasEvoluRelay = E.toEvoluTransports(relayUrls).length > 0;
  const listeners = new Set<(ownerId: OwnerId) => void>();
  const openedAt = performance.now();
  diag("evolu.open", { relayUrls, hasEvoluRelay, memoryOnly });
  const evolu = diagnoseEvolu(
    await E.openLinkyEvolu(run, {
      mnemonic: secrets.appMnemonic,
      relayUrls,
      memoryOnly,
      onDatabaseDeleted: reg.get(platformAtom).lifecycle.reload,
      onOwnerDeleted: (id) => listeners.forEach((l) => l(id)),
    }),
  );
  if (diagnosticsEnabled()) {
    diag("evolu.opened", {
      ms: msSince(openedAt),
      name: evolu.name,
      appOwner: evolu.appOwner.id,
    });
    watchEvoluSync(run.deps.syncState, evolu.name);
  }
  const opened: OpenedEvolu = {
    evolu,
    run,
    hasEvoluRelay,
    memoryOnly,
    onOwnerDeleted: (l) => (listeners.add(l), () => void listeners.delete(l)),
  };
  reg.set(evoluAtom, opened);
  return opened;
};
