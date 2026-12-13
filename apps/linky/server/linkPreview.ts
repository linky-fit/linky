import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface LinkPreviewResult {
  description: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  siteName: string;
  title: string;
  url: string;
}

const MAX_BYTES = 512_000;

const isPrivateV4 = (addr: string) => {
  const o = addr.split(".").map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n))) return true;
  const [a = 0, b = 0] = o;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
};

const isPrivateIp = (addr: string) => {
  if (isIP(addr) === 4) return isPrivateV4(addr);
  if (isIP(addr) !== 6) return true;
  const low = addr.toLowerCase();
  const mapped = low.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped
    ? isPrivateV4(mapped)
    : low === "::" || low === "::1" || /^(fc|fd|fe[89ab])/.test(low);
};

const assertSafe = async (url: URL) => {
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("Unsupported protocol");
  if (url.username || url.password)
    throw new Error("Credentials are not allowed");
  if (url.port && url.port !== "80" && url.port !== "443")
    throw new Error("Non-standard ports are not allowed");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host))
    throw new Error("Local hosts are not allowed");
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error("Private IP is not allowed");
    return;
  }
  const addrs = await lookup(host, { all: true, verbatim: true });
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address)))
    throw new Error("Private host is not allowed");
};

const fetchHtml = async (initial: URL) => {
  let target = initial;
  for (let i = 0; i <= 3; i += 1) {
    await assertSafe(target);
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 8_000);
    try {
      const res = await fetch(target, {
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": "LinkyLinkPreview/1.0 (+https://linky.fit)",
        },
        redirect: "manual",
        signal: ac.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || i === 3) throw new Error("Too many redirects");
        target = new URL(loc, target);
        continue;
      }
      if (!res.ok) throw new Error(`Target returned ${res.status}`);
      const ct = res.headers.get("content-type")?.toLowerCase() ?? "";
      if (!ct.includes("text/html") && !ct.includes("xhtml"))
        throw new Error("Target is not HTML");
      if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES)
        throw new Error("Page is too large");
      const reader = res.body?.getReader();
      if (!reader) return { html: await res.text(), url: target };
      const chunks: Uint8Array[] = [];
      let len = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((len += value.byteLength) > MAX_BYTES) {
          await reader.cancel();
          throw new Error("Page is too large");
        }
        chunks.push(value);
      }
      return { html: Buffer.concat(chunks, len).toString("utf8"), url: target };
    } finally {
      clearTimeout(t);
    }
  }
  throw new Error("Could not load page");
};

const decodeHtml = (v: string) =>
  v
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, c: string) => String.fromCodePoint(Number(c)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, c: string) =>
      String.fromCodePoint(Number.parseInt(c, 16)),
    )
    .replace(/\s+/g, " ")
    .trim();

const attrsOf = (tag: string) => {
  const m = new Map<string, string>();
  for (const r of tag.matchAll(
    /([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
  ))
    m.set(
      String(r[1]).toLowerCase(),
      decodeHtml(String(r[2] ?? r[3] ?? r[4] ?? "")),
    );
  return m;
};

const getMeta = (html: string, names: readonly string[]) => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const a = attrsOf(tag);
    const key = (a.get("property") ?? a.get("name") ?? "").toLowerCase();
    const content = a.get("content")?.trim();
    if (names.includes(key) && content) return content;
  }
  return null;
};

const getFavicon = (html: string) => {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const a = attrsOf(tag);
    const href = a.get("href")?.trim();
    if (
      href &&
      (a.get("rel")?.toLowerCase() ?? "").split(/\s+/).includes("icon")
    )
      return href;
  }
  return null;
};

const pubUrl = (v: string | null, base: URL) => {
  if (!v) return null;
  try {
    const u = new URL(v, base);
    return u.protocol === "http:" || u.protocol === "https:"
      ? u.toString()
      : null;
  } catch {
    return null;
  }
};

const limit = (v: string | null, max: number) =>
  v?.replace(/\s+/g, " ").trim().slice(0, max) || null;

export const fetchLinkPreview = async (
  rawUrl: string,
): Promise<LinkPreviewResult> => {
  if (!rawUrl || rawUrl.length > 2_000) throw new Error("Invalid URL");
  const { html, url } = await fetchHtml(new URL(rawUrl));
  const rawTitle = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = limit(
    getMeta(html, ["og:title", "twitter:title"]) ??
      (rawTitle ? decodeHtml(rawTitle.replace(/<[^>]+>/g, "")) : null),
    200,
  );
  if (!title) throw new Error("Page has no title");
  return {
    description: limit(
      getMeta(html, ["og:description", "twitter:description", "description"]),
      320,
    ),
    faviconUrl: pubUrl(getFavicon(html) ?? "/favicon.ico", url),
    imageUrl: pubUrl(
      getMeta(html, ["og:image", "twitter:image", "twitter:image:src"]),
      url,
    ),
    siteName:
      limit(getMeta(html, ["og:site_name"]), 80) ??
      url.hostname.replace(/^www\./, ""),
    title,
    url: url.toString(),
  };
};
