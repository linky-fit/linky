import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { NO_WRITE, runWrite } from "../../lib/storeWrite";
import { CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY } from "../../utils/constants";
import * as M from "../../utils/mint";
import { asyncVal, keep, logApp, mapAsync2, platformAtom } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { appOwnerIdAtom, settingsRepositoryAtom } from "../session/store";
import { ownerStorageKey } from "./ownerStorage";
export interface DefaultMintChoice {
  readonly mint: string | null;
  readonly chosen: boolean;
}
const overrideRevAtom = keep(0);
const npubCashSuggestionAtom = keep<string | null>(null);
const overrideKey = (id: string) =>
  ownerStorageKey(M.CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY, id);
const readOverride = (kv: KeyValueStorage, id: string) =>
  M.normalizeMintUrl(kv.getItem(overrideKey(id))) || null;
export const defaultMintChoiceAtom = Atom.readable((get): DefaultMintChoice => {
  get(overrideRevAtom);
  const ownerId = asyncVal(get(appOwnerIdAtom));
  const ov =
    ownerId === null ? null : readOverride(get(platformAtom).kv, ownerId);
  return ov === null
    ? { mint: get(npubCashSuggestionAtom), chosen: false }
    : { mint: ov, chosen: true };
});
export const defaultMintAtom = Atom.readable((get) =>
  M.effectiveDefaultMintUrl(
    get(defaultMintChoiceAtom).mint,
    get(allowTestMintsAtom),
    get(platformAtom).config.mainMintUrl,
  ),
);
export const defaultMintCommandsAtom = mapAsync2(
  appOwnerIdAtom,
  settingsRepositoryAtom,
  (ownerId, settings, get) => {
    const { kv, config } = get(platformAtom);
    const { registry } = get;
    const writeOv = (mint: string) => {
      kv.setItem(overrideKey(ownerId), mint);
      registry.update(overrideRevAtom, (r) => r + 1);
    };
    const setDefaultMint = async (mint: string) => {
      const cleaned = M.normalizeMintUrl(mint);
      if (!cleaned) return NO_WRITE;
      writeOv(cleaned);
      logApp(
        "settings.defaultMint",
        `Default mint set to ${M.formatMintHost(cleaned)}`,
        { mint: cleaned },
      );
      const synced = await Effect.runPromise(settings.get("defaultMint"));
      return M.normalizeMintUrl(synced ?? "") === cleaned
        ? NO_WRITE
        : runWrite(settings.set("defaultMint", cleaned));
    };
    return {
      setDefaultMint,
      adoptSyncedDefaultMint: (synced: string | null) => {
        const cleaned = M.normalizeMintUrl(synced ?? "");
        if (cleaned && readOverride(kv, ownerId) !== cleaned) writeOv(cleaned);
      },
      suggestDefaultMint: (mint: string) =>
        registry.set(npubCashSuggestionAtom, M.normalizeMintUrl(mint) || null),
      seedOnboardingDefaultMint: () => {
        if (kv.getItem(CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY) !== "1")
          return NO_WRITE;
        kv.removeItem(CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY);
        return readOverride(kv, ownerId) === null
          ? setDefaultMint(config.mainMintUrl)
          : NO_WRITE;
      },
    };
  },
);
