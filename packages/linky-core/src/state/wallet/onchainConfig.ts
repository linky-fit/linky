import { AppData, AppDataQuery } from "@linky-fit/linkstr";
import { linkstrRuntimeAtom } from "@linky-fit/linkstr-react";
import {
  ONCHAIN_CONFIG_IDENTIFIER,
  type OnchainConfig,
} from "@linky-fit/onchain-transfer";
import { Effect, Stream } from "effect";
import { newestOnchainConfig } from "../../lib/onchainTransfers";
import { platformAtom } from "../platform";
export type OnchainConfigState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly config: OnchainConfig };
export const onchainConfigAtom = linkstrRuntimeAtom.atom((get) => {
  const operator = get(platformAtom).config.onchainOperator;
  if (operator === null)
    return Stream.succeed<OnchainConfigState>({ status: "unavailable" });
  return Stream.unwrap(
    Effect.gen(function* () {
      const appData = yield* AppData;
      const query = new AppDataQuery({
        authors: [operator.pubkey],
        identifiers: [ONCHAIN_CONFIG_IDENTIFIER],
      });
      const toState = (
        events: Parameters<typeof newestOnchainConfig>[0],
      ): OnchainConfigState => {
        const config = newestOnchainConfig(events, operator.pubkey);
        return config === null
          ? { status: "unavailable" }
          : { status: "ready", config };
      };
      const initial = appData.fetch(query).pipe(
        Effect.map(toState),
        Effect.catch(() =>
          Effect.succeed<OnchainConfigState>({ status: "unavailable" }),
        ),
      );
      const updates = yield* appData.watch(query);
      return Stream.concat(
        Stream.fromEffect(initial),
        updates.pipe(Stream.map((e) => toState([e]))),
      );
    }),
  );
});
