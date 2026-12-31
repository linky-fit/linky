import {
  linkstrRuntimeAtom,
  type AtomRegistry,
} from "@linky-fit/linkstr-react";
import {
  BASIC_SIGNER_PERMISSIONS,
  RemoteSigner,
  type NostrConnectRequest,
  type RelayUrl,
  type SignerPairing,
  type SignerRequest,
} from "@linky-fit/linkstr";
import { Effect, Schedule } from "effect";
import { Atom } from "effect/reactivity";
import { nowSeconds } from "../../utils/time";
import { platformAtom } from "../platform";
import { authorizeSignerRequest, dropSignerPrompts } from "./prompts";
import {
  addConnectedApp,
  connectedAppOf,
  connectedAppsAtom,
  removeConnectedApp,
} from "./store";

/** A `nostrconnect://` link in front of the user; `sending` once they approved it. */
export interface AppConnectionRequest {
  /** The id the connection gets. */
  readonly id: string;
  readonly link: NostrConnectRequest;
  /** The link's relays this build connects to. */
  readonly relays: ReadonlyArray<RelayUrl>;
  readonly phase:
    | "confirm"
    | "sending"
    | "connected"
    | "undelivered"
    | "notSaved";
}

export const appConnectionRequestAtom = Atom.keepAlive(
  Atom.make<AppConnectionRequest | null>(null),
);

/** Closes the dialog of a connection that has ended; one never stored still has to say so. */
export const closeAppConnection = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
): void => {
  const request = registry.get(appConnectionRequestAtom);
  if (request?.id === id && request.phase !== "notSaved")
    registry.set(appConnectionRequestAtom, null);
};

/** The `bunker://` link on screen, waiting for the app it is pasted into. */
export interface OpenPairing {
  readonly pairing: SignerPairing;
  /** Holds the pairing's secret; never log it. */
  readonly uri: string;
  /** This device refused to store the last app that used the link. */
  readonly notSaved?: boolean;
}

export const openPairingAtom = Atom.keepAlive(
  Atom.make<OpenPairing | null>(null),
);

const LOCK_TTL_MS = 30_000;
/** How soon a tab takes over an app whose serving tab closed. */
const RETRY_INTERVAL = "2 seconds";

/**
 * Answers one app while mounted, from its first message on: a pairing or an
 * approved link stores the connection under the same id and goes on serving
 * it. One tab serves an app at a time.
 */
const servedAppAtom = Atom.family((id: string) =>
  linkstrRuntimeAtom.atom((get) => {
    const { registry } = get;
    const { lifecycle } = registry.get(platformAtom);
    const authorize = (request: SignerRequest) =>
      authorizeSignerRequest(registry, id, request);

    const serve = Effect.flatMap(RemoteSigner, (signer) => {
      const open = registry.get(openPairingAtom);
      if (open?.pairing.id === id) {
        return signer.servePairing({
          pairing: open.pairing,
          authorize,
          onPaired: ({ connection, metadata }) => {
            // Serving outlives a link the user closed for a moment.
            if (registry.get(openPairingAtom)?.pairing.id !== id) return false;
            const added = addConnectedApp(registry, {
              ...connection,
              ...metadata,
              permissions: BASIC_SIGNER_PERMISSIONS,
              connectedAtSec: nowSeconds(),
            });
            registry.set(
              openPairingAtom,
              added ? null : { ...open, notSaved: true },
            );
            return added;
          },
        });
      }
      const request = registry.get(appConnectionRequestAtom);
      if (request?.id === id && request.phase === "sending") {
        const { link, relays } = request;
        const app = {
          id,
          clientPubkey: link.clientPubkey,
          relays,
          name: link.name,
          url: link.url,
          permissions: BASIC_SIGNER_PERMISSIONS,
          connectedAtSec: nowSeconds(),
        };
        if (!addConnectedApp(registry, app)) {
          registry.set(appConnectionRequestAtom, {
            ...request,
            phase: "notSaved",
          });
          return Effect.void;
        }
        return signer.serve({
          connection: app,
          authorize,
          greeting: {
            secret: link.secret,
            onSent: (delivered) => {
              // The user may have opened another link meanwhile.
              if (registry.get(appConnectionRequestAtom)?.id === id)
                registry.set(appConnectionRequestAtom, {
                  ...request,
                  phase: delivered ? "connected" : "undelivered",
                });
              if (!delivered) removeConnectedApp(registry, id, "undelivered");
            },
          },
        });
      }
      const app = connectedAppOf(registry, id);
      return app === undefined
        ? Effect.void
        : signer.serve({ connection: app, authorize });
    });

    return Effect.gen(function* () {
      // An atom's effect starts inside its own read, even across a yield, and
      // serving writes atoms that read this one.
      yield* Effect.promise(() => Promise.resolve());
      const context = yield* Effect.context<RemoteSigner>();
      const serveInThisTab = Effect.tryPromise((signal) =>
        lifecycle.withTabLockIfFree({
          key: `linky.connected_app.${id}`,
          ttlMs: LOCK_TTL_MS,
          fn: () =>
            Effect.runPromiseWith(context)(Effect.as(serve, "loggedOut"), {
              signal,
            }),
        }),
      ).pipe(Effect.orElseSucceed(() => undefined));
      yield* serveInThisTab.pipe(
        Effect.repeat({
          until: (outcome) => outcome === "loggedOut",
          schedule: Schedule.spaced(RETRY_INTERVAL),
        }),
      );
      if (removeConnectedApp(registry, id, "logout"))
        closeAppConnection(registry, id);
    }).pipe(
      Effect.ensuring(Effect.sync(() => dropSignerPrompts(registry, id))),
    );
  }),
);

/** While mounted, answers every connected app and the one being connected. */
export const connectedAppsServerAtom = Atom.make((get) => {
  const pairing = get(openPairingAtom)?.pairing;
  const request = get(appConnectionRequestAtom);
  const ids = new Set([
    ...get(connectedAppsAtom).map(({ id }) => id),
    ...(pairing ? [pairing.id] : []),
    ...(request?.phase === "sending" ? [request.id] : []),
  ]);
  for (const id of ids) get(servedAppAtom(id));
});
