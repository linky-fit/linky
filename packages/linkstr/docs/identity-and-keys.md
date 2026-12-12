# Identity and keys

Key codecs: `decodeNsec`, `encodeNsec`, `decodeNpub`, `encodeNpub`, `derivePubkey`, `deriveConversationKey` (key material — never log), `parsePubkey` (npub or case-insensitive hex), `identityFromNsec`, `decodeNprofile`, `decodeNprofilePubkey`, `encodeNprofile`.

Provide identity to Effect services with `LinkstrIdentity.fromSecretKey(secretKey)`.
