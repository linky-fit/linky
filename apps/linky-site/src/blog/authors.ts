import type { Author } from "./article";

const a = (
  name: string,
  avatar: string,
  bio: Author["bio"],
  extra?: Partial<Pick<Author, "nostr" | "x" | "linky">>,
): Author => ({ name, avatar, bio, ...extra });

export const hynek = a(
  "Hynek",
  "/blog/authors/hynek.jpg",
  {
    en: "Founder of the Czech Jednadvacet community, product manager at Trezor and founder of Linky. Works mainly on bitcoin adoption.",
    cs: "Zakladatel české Jednadvacet, produkťák v Trezoru a zakladatel projektu Linky. Pracuje především na adopci bitcoinu.",
  },
  {
    nostr: "npub1lz8xv2dnyryrk4vswkcgf52vqqzruqwuyp53s7pvusx4fef9fh2s7hh86s",
    x: "HynekJina",
  },
);
export const linkyTeam = a("Linky team", "/icon.svg", {
  en: "The people building Linky.",
  cs: "Lidé, kteří staví Linky.",
});
const kNpub = "npub1ejg8mwu74wspqrna4fx5wgz7jf8anceegst2ufvlcka442fceguqc6d8rf";
export const karelson = a(
  "karelson",
  "/blog/authors/karelson.svg",
  {
    en: "A Linky user who writes down what a newcomer needs to know, in the order they need it.",
    cs: "Uživatel Linky, který sepisuje, co nováček potřebuje vědět, a v pořadí, v jakém to potřebuje.",
    de: "Ein Linky-Nutzer, der aufschreibt, was ein Neuling wissen muss, und zwar in der Reihenfolge, in der er es braucht.",
  },
  { nostr: kNpub, linky: kNpub },
);
export const dejv = a(
  "Dejv",
  "/blog/authors/dejv.jpg",
  {
    en: "First developer at Linky. Dev lead at Vexl.",
    cs: "První vývojář Linky. Vede vývoj ve Vexlu.",
    sk: "Prvý vývojár Linky. Vedie vývoj vo Vexle.",
  },
  { linky: "dejv", x: "Kaladivo" },
);
