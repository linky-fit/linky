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
  (s) => s.subscribe,
);
export const liveSettingAtom = <K extends SettingKey>(key: K) =>
  Atom.make((get) =>
    Effect.gen(function* () {
      get(settingsChangesAtom);
      return yield* (yield* get.result(settingsRepositoryAtom)).get(key);
    }),
  );
const allowTestMintsSettingAtom = Atom.keepAlive(
  liveSettingAtom("allowTestMints"),
);
export const allowTestMintsAtom = Atom.readable((get) => {
  const { isDev, mainMintUrl } = get(platformAtom).config;
  return resolveAllowTestMints(
    Option.getOrNull(AsyncResult.value(get(allowTestMintsSettingAtom))),
    allowTestMintsByDefault(isDev, mainMintUrl),
  );
});
