import { Schema } from "effect";
import { MintUrl } from "../domain/primitives";

/** Display metadata published by the mint, independent of wallet trust. */
export const MintProfile = Schema.Struct({
  message: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  longDescription: Schema.NullOr(Schema.String),
  contacts: Schema.Array(
    Schema.Struct({ method: Schema.String, info: Schema.String }),
  ),
  version: Schema.NullOr(Schema.String),
  nuts: Schema.Array(Schema.Natural),
  units: Schema.Array(Schema.String),
});
export type MintProfile = typeof MintProfile.Type;

export class MintInfo extends Schema.Class<MintInfo>("MintInfo")({
  url: MintUrl,
  name: Schema.NullOr(Schema.String),
  profile: Schema.optionalKey(MintProfile),
  /**
   * Cashu-side input fee of the preferred active keyset, per thousand proof
   * inputs (NUT-02 `input_fee_ppk`, 0 when the keyset omits it); null when
   * the wallet has no bound keyset.
   */
  inputFeePpk: Schema.NullOr(Schema.Natural),
  /** NUT-15 multi-path payments. */
  supportsMpp: Schema.Boolean,
  /** NUT-11 P2PK: sends may lock their proofs to a key (`SendDraft.lockTo`). */
  supportsP2pk: Schema.Boolean,
  /** Known test URL or published metadata advertising simulated Lightning. */
  isFakeLightning: Schema.Boolean,
  iconUrl: Schema.NullOr(Schema.String),
}) {}
