import { Schema, SchemaTransformation } from "effect";

const Flag = Schema.Literals(["1", "0"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (flag) => flag === "1",
      encode: (on) => (on ? "1" : "0"),
    }),
  ),
);

const settingSchemas = {
  linkyAccountDeleted: Schema.Literal("deleted"),
  voiceCalls: Schema.fromJsonString(
    Schema.Struct({
      enabled: Schema.Boolean,
      accept: Schema.Boolean,
    }),
  ),
  /** The contacts onboarding the user dismissed; absent while it still shows. */
  onboardingTutorial: Schema.Literal("dismissed"),
  /** The mint new payments use by default. */
  defaultMint: Schema.NonEmptyString,
  /** Explicitly trusted token issuers, independent of the default mint. */
  trustedMints: Schema.fromJsonString(Schema.Array(Schema.String)),
  /** Issuers whose new payments should move to the default mint, or a chosen destination in a wallet without one. */
  mintSwapRules: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        source: Schema.String,
        target: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  /** Additional mints explicitly accepted on new payment requests. */
  acceptedMints: Schema.fromJsonString(Schema.Array(Schema.String)),
  /** Whether test mints are visible; absent means the app's build default. */
  allowTestMints: Flag,
  /** The display currencies the user enabled; the app drops ones it does not know. */
  displayCurrencies: Schema.fromJsonString(Schema.Array(Schema.String)),
  /** Whether the user passes the contacts' network listings on to their own contacts; absent means on. */
  passOnListings: Flag,
  /** Mirror contact public keys in a self-encrypted NIP-51 set. Absent means on. */
  publishPrivateContacts: Flag,
  /** Whether trusted mint URLs are shared with saved contacts; absent means on. */
  shareTrustedMints: Flag,
  /** Whether the user offers cash for bitcoin or wants cash for it; absent means neither. */
  cashIntent: Schema.Literals(["offer", "want"]),
  /** The currency codes the user pays bank transfers in for their contacts; absent until set or carried over from the profile status. */
  proxyPaymentCurrencies: Schema.fromJsonString(Schema.Array(Schema.String)),
  /** How many legacy lane changes a device had copied into the shards when it last ingested them; removal gate in linky-core/src/react/migrations/AGENTS.md. */
  legacyLaneChanges: Schema.FiniteFromString,
};

export type SettingKey = keyof typeof settingSchemas;

export type SettingValues = {
  readonly [K in SettingKey]: Schema.Schema.Type<(typeof settingSchemas)[K]>;
};

/**
 * Every synced setting and the schema between its value and the stored text.
 * Keys and encodings are synced data: add keys, never rename one or change its encoding.
 */
export const LinkySettings: {
  readonly [K in SettingKey]: Schema.Codec<
    SettingValues[K],
    Schema.Codec.Encoded<(typeof settingSchemas)[K]>
  >;
} = settingSchemas;
