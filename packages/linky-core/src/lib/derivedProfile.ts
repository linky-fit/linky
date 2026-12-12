import type { Lang } from "../i18n/index";
const DOMAIN = "linky.fit";
const CS =
  "Alžběta Adéla Adriana Anežka Aneta Anna Barbora Beáta Bohdana Bohumila Břetislava Daniela Darina Denisa Diana Dominika Dorota Eliška Emma Eva Františka Gabriela Hana Helena Ilona Irena Ivana Jana Jarmila Jaroslava Jitka Johanka Julie Justýna Karolína Kateřina Klára Kristýna Laura Lenka Ludmila Lucie Magdaléna Markéta Martina Michaela Monika Natálie Nela Nikola Olga Pavla Petra Radka Renata Romana Růžena Sabina Simona Soňa Šárka Tereza Veronika Viktorie Vlasta Zdeňka Zuzana Adam Adrian Albert Aleš Alex Andrej Antonín Bohumír Daniel David Dominik Filip František Hynek Jakub Jan Jaroslav Jindřich Jirí Jonáš Josef Karel Kristián Lukáš Martin Matěj Mikuláš Milan Ondřej Patrik Pavel Petr Radek Robert Roman Stanislav Šimon Tomáš Václav Viktor Vojtěch Zdeněk".split(
    " ",
  );
const EN =
  "Alice Amelia Ava Bella Charlotte Chloe Daisy Ella Emily Emma Grace Hannah Isabella Isla Ivy Layla Lily Lucy Mia Nora Olivia Ruby Sophia Violet Willow Zoe Aaron Alexander Benjamin Callum Charlie Daniel Ethan Felix Finn George Harry Henry Isaac Jack James Leo Liam Lucas Max Michael Noah Oliver Oscar Samuel Theodore Thomas William".split(
    " ",
  );
const hash32 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1)
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
};
export const buildLoreleiAvatarUrl = (seed: string): string =>
  `https://api.dicebear.com/9.x/lorelei/svg?${new URLSearchParams({ seed: seed.trim() || "linky", backgroundColor: "b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf" })}`;
export const deriveDefaultLightningAddress = (npub: string): string =>
  npub.trim() ? `${npub.trim()}@${DOMAIN}` : "";
export const parseDefaultLightningAddressNpub = (
  addr: string,
): string | null => {
  const n = addr.trim();
  const sfx = `@${DOMAIN}`;
  return n.toLowerCase().endsWith(sfx)
    ? n.slice(0, -sfx.length).trim() || null
    : null;
};
export const omitSyntheticContactLightningAddress = (
  addr: string,
  npub: string,
): string => {
  const n = addr.trim();
  const k = npub.trim().toLowerCase();
  if (!n || !k) return n;
  return parseDefaultLightningAddressNpub(n)?.trim().toLowerCase() === k
    ? ""
    : n;
};
export const deriveDefaultProfile = (npub: string, lang: Lang = "en") => {
  const n = npub.trim();
  const list = lang === "cs" ? CS : EN;
  return {
    name: (n ? list[hash32(n) % list.length] : list[0]) ?? "Linky",
    lnAddress: deriveDefaultLightningAddress(n),
    pictureUrl: buildLoreleiAvatarUrl(n),
  };
};
export const contactPictureUrl = (
  npub: string | null | undefined,
  byNpub: Readonly<Record<string, string | null | undefined>>,
): string | null => (npub ? byNpub[npub] || buildLoreleiAvatarUrl(npub) : null);
