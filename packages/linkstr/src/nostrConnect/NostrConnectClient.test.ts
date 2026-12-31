import { Effect, Exit, Fiber, Layer } from "effect";
import { RelayUrl } from "../domain/primitives";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { makeIdentity } from "../testing";
import { relayBus } from "../testing/relayBus";
import { NostrConnectClientDraft } from "./client";
import {
  DEVICE_AUTHORIZATION_PERMISSION,
  deviceAuthorizationTemplate,
  parseNostrConnectUri,
  verifyDeviceAuthorization,
} from "./codec";
import { NostrConnect } from "./NostrConnect";
import { NostrConnectClient } from "./NostrConnectClient";

const employee = makeIdentity();
const device = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");

const runBoth = <A, E>(
  program: Effect.Effect<A, E, NostrConnect | NostrConnectClient>,
): Promise<Exit.Exit<A, E>> => {
  const transport = Layer.succeed(NostrTransport, relayBus());
  const layer = Layer.mergeAll(
    NostrConnect.layer.pipe(
      Layer.provide(LinkstrIdentity.fromSecretKey(employee.secretKey)),
    ),
    NostrConnectClient.layer,
  ).pipe(Layer.provide(transport));
  return Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
};

const draft = new NostrConnectClientDraft({
  relays: [relay],
  perms: [DEVICE_AUTHORIZATION_PERMISSION],
  name: "Platit prosím",
  url: "https://platitprosim.cz",
});

describe("NostrConnectClient", () => {
  it("gets a device authorization signed by the user's signer, end to end", async () => {
    const exit = await runBoth(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* (yield* NostrConnectClient).open(draft);
          const request = parseNostrConnectUri(session.uri);
          assert(request !== null);
          const login = yield* Effect.forkChild(
            (yield* NostrConnect).login(request),
          );
          expect(yield* session.connected).toBe(employee.pubkey);
          const signed = yield* session.signEvent(
            deviceAuthorizationTemplate({
              device: device.pubkey,
              app: "Platit prosím",
            }),
          );
          return { signed, receipt: yield* Fiber.join(login) };
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    const { signed, receipt } = exit.value;
    expect(receipt.authorizedDevice).toBe(device.pubkey);
    expect(verifyDeviceAuthorization(JSON.stringify(signed))).toMatchObject({
      author: employee.pubkey,
      device: device.pubkey,
      app: "Platit prosím",
    });
  });
});
