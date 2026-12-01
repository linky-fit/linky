import {
  Profiles,
  runLinkstr,
  type NostrSecretKey,
  type ProfileMetadata,
  type RelayUrl,
} from "@linky-fit/linkstr";
import { Effect, Exit } from "effect";

/**
 * Publishes a profile under the identity a switch moves to, through a runtime
 * of its own, so the app's runtime, its outbox and its inbox stay with the
 * current identity until the switch is stored. Resolves whether a relay took it.
 */
export const publishCandidateProfile = (
  secretKey: NostrSecretKey,
  relays: ReadonlyArray<RelayUrl>,
  allowInsecureLocalhost: boolean,
  metadata: ProfileMetadata,
): Promise<boolean> =>
  runLinkstr(
    {
      secretKey,
      readRelays: relays,
      writeRelays: relays,
      allowInsecureLocalhost,
    },
    Effect.exit(
      Effect.flatMap(Profiles, (profiles) => profiles.publishProfile(metadata)),
    ),
  ).then(Exit.isSuccess, () => false);
