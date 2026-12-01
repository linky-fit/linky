/**
 * The specs the Expo web build of apps/linky passes, run by `bun run e2e expo`.
 * Each stage of the rewrite adds the specs its screens satisfy; the Vite
 * target runs every spec but `expo/`, whatever this list holds.
 */
export const EXPO_SPECS: ReadonlyArray<string> = [
  "expo/navigation.spec.ts",
  "expo/contacts.spec.ts",
  "expo/wallet.spec.ts",
  "expo/chat.spec.ts",
  "expo/payments.spec.ts",
  "expo/tour.spec.ts",
  "evolu-servers.spec.ts",
  "listings.spec.ts",
  "npubcash.spec.ts",
  "wallet-lease.spec.ts",
  "new-account.spec.ts",
  "security-policy.spec.ts",
  "duplicate-contact-routing.spec.ts",
  "evolu-sync.spec.ts",
  "block-contact.spec.ts",
  "restore.spec.ts",
  "lightning-address-identity.spec.ts",
  "receive-deferred.spec.ts",
  "mint-management.spec.ts",
  "chat-payment-request.spec.ts",
  "evolu-quota-recovery.spec.ts",
  "shards.spec.ts",
  "seed-restore-chat-tokens.spec.ts",
  "linkshu-migration.spec.ts",
  "password-manager-save.spec.ts",
  "nut18-external-wallet.spec.ts",
  "profile-edit.spec.ts",
  "boot-recovery.spec.ts",
  "recurring-payments.spec.ts",
  "lane-migration.spec.ts",
  "cashu-sync.spec.ts",
  "appshell-parity.spec.ts",
];
