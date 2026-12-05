import { isPubkey } from "@linky-fit/linkstr";
import { BeaconPermissionState } from "@linky-fit/linky-core/lib/beaconPort";
import { requireNativeModule, type NativeModule } from "expo";
import { Schema } from "effect";
import { e2eBeaconFeed } from "./beaconFeed";

declare class ExpoLinkingModule extends NativeModule<{
  onURLReceived: (event: { readonly url: string }) => void;
}> {}

const SightingState = Schema.Literals(["nearby", "buy", "sell"]);

/**
 * Feeds the beacon from `linky://e2e-beacon?permission=granted&nearby=<pubkey>:<state>,...`,
 * which a phone test opens through the system; installed only in E2E builds.
 */
export const listenForE2eBeaconLinks = (): void => {
  requireNativeModule<ExpoLinkingModule>("ExpoLinking").addListener(
    "onURLReceived",
    ({ url }) => {
      if (!url.startsWith("linky://e2e-beacon")) return;
      const params = new URL(url).searchParams;
      const permission = params.get("permission");
      if (Schema.is(BeaconPermissionState)(permission))
        e2eBeaconFeed.permission(permission);
      const nearby = params.get("nearby");
      if (nearby === null) return;
      e2eBeaconFeed.nearby(
        nearby.split(",").flatMap((entry) => {
          const [pubkey, state] = entry.split(":");
          return pubkey !== undefined &&
            isPubkey(pubkey) &&
            Schema.is(SightingState)(state)
            ? [{ pubkey, state }]
            : [];
        }),
      );
    },
  );
};
