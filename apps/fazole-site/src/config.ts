const env = import.meta.env;

export const siteConfig = {
  webAppUrl: env.VITE_WEB_APP_URL || "https://app.fazole.fit",
  contactUrl: env.VITE_CONTACT_URL || "/api/contact",
  supportNpub:
    "npub1wfxgaznkc7xz9t7zk6mwrn665twz6ghqdgmx0l3lumus2hhjs0yquvld92",
  supportRelays: [
    "wss://nostr.linky.fit",
    "wss://relay.damus.io",
    "wss://nos.lol",
  ],
  lightningAddressHost: "npub.linky.fit",
  linkyUrl: "https://linky.fit",
  githubUrl: "https://github.com/linky-fit/linky",
} as const;
