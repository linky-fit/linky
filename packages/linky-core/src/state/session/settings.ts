import type { SettingKey } from "@linky-fit/linksync";
import { Effect, Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  allowTestMintsByDefault,
  resolveAllowTestMints,
} from "../../lib/testMintGate";
import { platformAtom } from "../platform";
import { changesAtom } from "./live";
import { settingsRepositoryAtom } from "./store";

const settingsChangesAtom = changesAtom(
  settingsRepositoryAtom,
  (settings) => settings.subscribe,
);

/** A synced setting, re-read whenever the settings change. */
export const liveSettingAtom = <K extends SettingKey>(key: K) =>
  Atom.make((get) =>
    Effect.gen(function* () {
      get(settingsChangesAtom);
      const settings = yield* get.result(settingsRepositoryAtom);
      return yield* settings.get(key);
    }),
  );

export const allowTestMintsSettingAtom = Atom.keepAlive(
  liveSettingAtom("allowTestMints"),
);

/** The synced "Allow test mints" preference; unset (or not read yet) follows the build default. */
export const allowTestMintsAtom = Atom.readable((get) => {
  const { config } = get(platformAtom);
  return resolveAllowTestMints(
    Option.getOrNull(AsyncResult.value(get(allowTestMintsSettingAtom))),
    allowTestMintsByDefault(config.isDev, config.mainMintUrl),
  );
});
