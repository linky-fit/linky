import { promises as dns, type LookupAddress } from "node:dns";
import {
  BlockList,
  isIPv4,
  SocketAddress,
  type IPVersion,
  type LookupFunction,
} from "node:net";
import type { ReadableStream } from "node:stream/web";
// The explicit entry bypasses Bun's shim, which ignores connect.lookup.
import { Agent, fetch } from "undici/index.js";

const MAX_BODY_BYTES = 64 * 1024;
const REDIRECTS = [301, 302, 303, 307, 308];

const blockListOf = (cidrs: string, type: IPVersion): BlockList => {
  const list = new BlockList();
  for (const cidr of cidrs.split(" ")) {
    const [net = "", prefix = "0"] = cidr.split("/");
    list.addSubnet(net, Number(prefix), type);
  }
  return list;
};

const ipv4Reserved = blockListOf(
  "0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4",
  "ipv4",
);
const ipv6GlobalUnicast = blockListOf("2000::/3", "ipv6");
const ipv6Reserved = blockListOf(
  "2001:2::/48 2001:10::/28 2001:20::/28 2001:db8::/32 2002::/16",
  "ipv6",
);

export const isPublicAddress = (ip: string): boolean => {
  try {
    const addr = new SocketAddress({
      address: ip,
      family: isIPv4(ip) ? "ipv4" : "ipv6",
    });
    return addr.family === "ipv4"
      ? !ipv4Reserved.check(addr)
      : ipv6GlobalUnicast.check(addr) && !ipv6Reserved.check(addr);
  } catch {
    return false;
  }
};

export const isAllowedTarget = (url: URL): boolean => {
  const h = url.hostname.toLowerCase();
  const blocked =
    /^[\d.]+$/u.test(h) ||
    h.includes(":") ||
    h === "localhost" ||
    /\.(localhost|local|internal)$/u.test(h);
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    !blocked &&
    h.includes(".")
  );
};

export class EgressPolicyError extends Error {
  override readonly name = "EgressPolicyError";
}
export interface SafeFetchResult {
  status: number;
  text: string;
  contentType: string | null;
}
export interface HopResponse extends SafeFetchResult {
  location: string | null;
}
export interface Transport {
  lookup: (hostname: string) => Promise<LookupAddress[]>;
  request: (url: URL, addresses: LookupAddress[]) => Promise<HopResponse>;
}

const pinnedLookup =
  (addrs: LookupAddress[]): LookupFunction =>
  (_h, opts, cb) =>
    opts.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);

const readBoundedBody = async (
  body: ReadableStream<Uint8Array> | null,
): Promise<string> => {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  for (let len = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    if ((len += value.byteLength) > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error("Proxy response is too large");
    }
    chunks.push(value);
  }
};

export const pinnedTransport: Transport = {
  lookup: (h) => dns.lookup(h, { all: true }),
  request: async (url, addrs) => {
    const agent = new Agent({
      connect: { lookup: pinnedLookup(addrs) },
      maxResponseSize: MAX_BODY_BYTES,
    });
    try {
      const res = await fetch(url, {
        dispatcher: agent,
        redirect: "manual",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      return {
        status: res.status,
        text: await readBoundedBody(res.body),
        contentType: res.headers.get("content-type"),
        location: res.headers.get("location"),
      };
    } finally {
      await agent.close();
    }
  },
};

export const safeFetch = async (
  url: URL,
  transport: Transport = pinnedTransport,
): Promise<SafeFetchResult> => {
  for (let target = url, redirects = 0; ; redirects += 1) {
    if (!isAllowedTarget(target))
      throw new EgressPolicyError(`Target not allowed: ${target.origin}`);
    const addrs = await transport.lookup(target.hostname);
    if (!addrs.length || !addrs.every((e) => isPublicAddress(e.address)))
      throw new EgressPolicyError(
        `${target.hostname} resolves to a non-public address`,
      );
    const { location, ...result } = await transport.request(target, addrs);
    if (!REDIRECTS.includes(result.status) || location === null) return result;
    if (redirects === 3) throw new EgressPolicyError("Too many redirects");
    target = new URL(location, target);
  }
};
