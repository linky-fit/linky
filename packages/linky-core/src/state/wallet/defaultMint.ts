import type { SettingsRepository } from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Effect, Option } from "effect";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import {
  CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY,
  effectiveDefaultMintUrl,
  formatMintHost,
  normalizeMintUrl,
} from "../../utils/mint";
import { NO_WRITE, runWrite, type WriteOutcome } from "../../lib/storeWrite";
import { platformAtom } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { appOwnerIdAtom, settingsRepositoryAtom } from "../session/store";
import { ownerStorageKey } from "./ownerStorage";

// Bumped after every write of the device override, which lives outside any atom.
const overrideRevisionAtom = Atom.keepAlive(Atom.make(0));

const readOverride = (kv: KeyValueStorage, ownerId: string): string | null =>
  normalizeMintUrl(
    kv.getItem(
      ownerStorageKey(CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY, ownerId),
    ),
  ) || null;

/** The saved preference survives hiding test mints. */
export const defaultMintAtom = Atom.readable((get) => {
  get(overrideRevisionAtom);
  const ownerId = Option.getOrNull(AsyncResult.value(get(appOwnerIdAtom)));
  return effectiveDefaultMintUrl(
    ownerId === null ? null : readOverride(get(platformAtom).kv, ownerId),
    get(allowTestMintsAtom),
  );
});

export interface DefaultMintCommands {
  /** Stores the user's choice on this device and in the synced setting; moves no funds. */
  readonly setDefaultMint: (
    mint: string,
    options?: { onlyIfUnset: boolean },
  ) => Promise<WriteOutcome>;
  /** Takes over a choice synced from another device. */
  readonly adoptSyncedDefaultMint: (synced: string | null) => void;
}

export const makeDefaultMintCommands = ({
  kv,
  ownerId,
  registry,
  settings,
}: {
  readonly kv: KeyValueStorage;
  readonly ownerId: string;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly settings: Pick<SettingsRepository, "get" | "set">;
}): DefaultMintCommands => {
  const overrideKey = ownerStorageKey(
    CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY,
    ownerId,
  );
  const writeOverride = (mint: string) => {
    kv.setItem(overrideKey, mint);
    registry.update(overrideRevisionAtom, (revision) => revision + 1);
  };

  const setDefaultMint: DefaultMintCommands["setDefaultMint"] = async (
    mint,
    options,
  ) => {
    const cleaned = normalizeMintUrl(mint);
    if (!cleaned) return NO_WRITE;
    const synced = await Effect.runPromise(settings.get("defaultMint"));
    if (options?.onlyIfUnset && (synced || readOverride(kv, ownerId)))
      return NO_WRITE;
    const outcome = await (normalizeMintUrl(synced) === cleaned
      ? NO_WRITE
      : runWrite(settings.set("defaultMint", cleaned)));
    if (!outcome.ok) return outcome;
    writeOverride(cleaned);
    reportAppLog({
      tag: "settings.defaultMint",
      summary: `Default mint set to ${formatMintHost(cleaned)}`,
      payload: { mint: cleaned },
    });
    return outcome;
  };

  return {
    setDefaultMint,
    adoptSyncedDefaultMint: (synced) => {
      const cleaned = normalizeMintUrl(synced ?? "");
      if (!cleaned || readOverride(kv, ownerId) === cleaned) return;
      writeOverride(cleaned);
    },
  };
};

/** The default mint writes for the session's app owner. */
export const defaultMintCommandsAtom = Atom.readable((get) =>
  AsyncResult.map(
    AsyncResult.all({
      ownerId: get(appOwnerIdAtom),
      settings: get(settingsRepositoryAtom),
    }),
    ({ ownerId, settings }) =>
      makeDefaultMintCommands({
        kv: get(platformAtom).kv,
        ownerId,
        registry: get.registry,
        settings,
      }),
  ),
);
