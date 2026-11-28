import { Schema } from "effect";
import bundled from "@linky-fit/linky-site/recommended-relays.json";
import { RecommendedRelayLists } from "@linky-fit/linky-core/utils/recommendedRelays";

/** The linky.fit relay recommendation this build ships with. */
export const bundledRecommendedRelays = Schema.decodeUnknownSync(
  RecommendedRelayLists,
)(bundled);
