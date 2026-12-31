// Human names for the nostr kinds the dev inspector surfaces.

const NOSTR_KIND_NAMES: Record<number, string> = {
  0: "profile",
  1: "note",
  3: "follow list",
  5: "delete",
  7: "reaction",
  14: "chat message",
  15: "chat media",
  1059: "gift wrap",
  10000: "mute list",
  10002: "relay list",
  10019: "Nutzap preferences",
  10050: "DM inbox relays",
  30000: "follow set",
  30315: "status",
  34133: "listings",
  38000: "mint recommendation",
  38172: "Cashu mint announcement",
};

export const nostrKindLabel = (kind: number): string => {
  const name = NOSTR_KIND_NAMES[kind];
  return name === undefined ? `kind ${kind}` : `${name} (${kind})`;
};
