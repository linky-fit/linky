import { Atom } from "effect/reactivity";
import {
  Inspector,
  inspectTransport,
  linkstrServices,
  makeNostrTransportSimplePool,
  observeTransport,
  RelayHealth,
} from "@linky-fit/linkstr";
import { Effect, Layer } from "effect";
import { linkstrConfigAtom } from "./config";
import { LinkstrNotConfigured } from "./errors";

/**
 * Rebuilds whenever `linkstrConfigAtom` changes, finalizing the previous
 * runtime's scope (and with it the relay pool). Commands and stream atoms
 * run on it.
 *
 * `Layer.fresh` is load-bearing: the service layers are stable references,
 * and Atom.runtime's registry-wide memo map would otherwise reuse instances
 * built for a previous config (a race on identity switch).
 */
export const linkstrRuntimeAtom = Atom.runtime((get) => {
  const config = get(linkstrConfigAtom);
  return Layer.unwrap(
    config === null
      ? Effect.fail(new LinkstrNotConfigured())
      : Effect.succeed(
          Layer.fresh(
            linkstrServices({
              secretKey: config.secretKey,
              dmRelays: config.dmRelays,
              appMessageFallback: config.appMessageFallback,
              readRelays: config.readRelays,
              writeRelays: config.writeRelays,
              // Both decorators are transparent taps over the same raw transport:
              // health folds connection state, the inspector streams diagnostics.
              transport: inspectTransport(
                observeTransport(
                  config.transport ??
                    makeNostrTransportSimplePool({
                      allowInsecureLocalhost: config.allowInsecureLocalhost,
                      subscribeWakeups: config.subscribeWakeups,
                      auth: config.dmRelays
                        ? {
                            secretKey: config.secretKey,
                            relays: [
                              ...config.readRelays,
                              ...(config.writeRelays ?? []),
                              ...config.dmRelays,
                            ],
                          }
                        : undefined,
                    }),
                ),
              ),
              outboxStore: config.outboxStore,
              inboxCursorStore: config.inboxCursorStore,
              handledWrapStore: config.handledWrapStore,
              watchCoverageStore: config.watchCoverageStore,
            }).pipe(
              Layer.provideMerge(
                config.inspector === true ? Inspector.live : Inspector.disabled,
              ),
              // Unlike the inspector, relay health is not dev-gated: it is the
              // production source of the relay settings status UI.
              Layer.provideMerge(RelayHealth.live),
            ),
          ),
        ),
  );
});
