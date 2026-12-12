import { Option, Schema } from "effect";
import { nip19, type Event } from "nostr-tools";
import { SimplePool } from "nostr-tools/pool";
import recommendedRelays from "../public/recommended-relays.json" with { type: "json" };
import { getNpubcashBaseUrl } from "./_npubcash.js";
import { safeFetch } from "./_safeFetch.js";

export interface SharedProfile {
  npub: string;
  name: string | null;
  picture: string | null;
  about: string | null;
  lightningAddress: string | null;
  status: string | null;
}

const DATA_IMAGE =
  /^data:(image\/(?:jpeg|png|webp|gif));base64,([a-z0-9+/]+=*)$/i;
const Nip05Names = Schema.fromJsonString(
  Schema.Struct({ names: Schema.Record(Schema.String, Schema.String) }),
);
const Opt = Schema.optional(Schema.Unknown);
const ProfileContent = Schema.fromJsonString(
  Schema.Struct({
    name: Opt,
    display_name: Opt,
    picture: Opt,
    about: Opt,
    lud16: Opt,
  }),
);
const text = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;

export const resolveProfilePubkey = async (
  id: string,
): Promise<string | null> => {
  const value = id.trim().toLowerCase();
  if (value.startsWith("npub1")) {
    try {
      const d = nip19.decode(value);
      return d.type === "npub" ? d.data : null;
    } catch {
      return null;
    }
  }
  if (!/^[a-z0-9._-]{1,64}$/.test(value)) return null;
  const url = new URL("/.well-known/nostr.json", getNpubcashBaseUrl());
  url.searchParams.set("name", value);
  const res = await safeFetch(url);
  return res.status === 200
    ? (Option.getOrNull(Schema.decodeUnknownOption(Nip05Names)(res.text))
        ?.names[value] ?? null)
    : null;
};

const isExpired = (e: Event) => {
  const exp = Number(e.tags.find(([n]) => n === "expiration")?.[1]);
  return exp > 0 && exp * 1000 <= Date.now();
};

export const loadSharedProfile = async (
  id: string,
): Promise<SharedProfile | null> => {
  const pubkey = await resolveProfilePubkey(id).catch(() => null);
  if (!pubkey) return null;
  const pool = new SimplePool();
  const [pEv, sEv] = await Promise.all([
    pool.get(
      recommendedRelays.nostr,
      { kinds: [0], authors: [pubkey] },
      { maxWait: 2500 },
    ),
    pool.get(
      recommendedRelays.nostr,
      { kinds: [30315], authors: [pubkey], "#d": ["general"] },
      { maxWait: 2500 },
    ),
  ])
    .catch(() => [null, null] as const)
    .finally(() => pool.destroy());
  const c = pEv
    ? Option.getOrNull(Schema.decodeUnknownOption(ProfileContent)(pEv.content))
    : null;
  const pic = text(c?.picture);
  return {
    npub: nip19.npubEncode(pubkey),
    name: text(c?.display_name) ?? text(c?.name),
    picture:
      pic?.startsWith("https://") || DATA_IMAGE.test(pic ?? "") ? pic : null,
    about: text(c?.about),
    lightningAddress: text(c?.lud16),
    status: sEv && !isExpired(sEv) ? text(sEv.content) : null,
  };
};

const escMap: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (v: string) => v.replace(/[&<>"']/gu, (c) => escMap[c] ?? c);

export const loadProfilePicture = async (id: string) => {
  const m = DATA_IMAGE.exec((await loadSharedProfile(id))?.picture ?? "");
  return m ? { contentType: m[1], bytes: Buffer.from(m[2], "base64") } : null;
};

const previewImageUrl = (pic: string | null, pageUrl: string): string => {
  if (!pic) return "https://app.linky.fit/pwa-512x512.png";
  if (pic.startsWith("data:")) {
    const u = URL.parse(pageUrl);
    if (!u) return `${pageUrl}/picture`;
    u.search = u.hash = "";
    u.pathname = `${u.pathname.replace(/\/$/, "")}/picture`;
    return u.toString();
  }
  return pic.startsWith("https://api.dicebear.com/")
    ? pic.replace(/\/svg(\?|$)/, "/png$1")
    : pic;
};

export const renderProfilePage = (
  template: string,
  profile: SharedProfile | null,
  pageUrl: string,
): string => {
  const name = profile?.name ?? "Linky";
  const title = profile ? `${name} on Linky` : "Linky";
  const desc = profile
    ? (profile.about ?? `Add ${name} on Linky to message and pay them.`)
    : "Linky connects people you care about with simple Bitcoin messaging and payments.";
  const tags = Object.entries({
    "og:type": "profile",
    "og:site_name": "Linky",
    "og:title": title,
    "og:description": desc.slice(0, 300),
    "og:image": previewImageUrl(profile?.picture ?? null, pageUrl),
    "og:url": pageUrl,
    "twitter:card": "summary",
  })
    .map(([p, c]) => `<meta property="${p}" content="${esc(c)}" />`)
    .join("\n    ");
  const data = JSON.stringify(profile).replaceAll("<", "\\u003c");
  return template
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(
      "</head>",
      () =>
        `    ${tags}\n    <script id="shared-profile" type="application/json">${data}</script>\n  </head>`,
    );
};
