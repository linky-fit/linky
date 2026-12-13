import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Schema as S } from "effect";
import { describe, expect, it } from "vitest";
import { systemPathRedirect } from "./pendingLinks";
const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const DEV_URL =
  "exp+linky://expo-development-client/?url=http%3A%2F%2F10.0.0.5%3A8081";
const [release, dev] = [systemPathRedirect(false), systemPathRedirect(true)];
const obj = S.Struct,
  arr = S.Array,
  opt = S.optional;
const NativeProjects = obj({
  _internal: obj({
    modResults: obj({
      ios: obj({
        infoPlist: obj({
          CFBundleURLTypes: arr(obj({ CFBundleURLSchemes: arr(S.String) })),
        }),
      }),
      android: obj({
        manifest: obj({
          manifest: obj({
            application: arr(
              obj({
                activity: arr(
                  obj({
                    "intent-filter": opt(
                      arr(
                        obj({
                          data: opt(
                            arr(
                              obj({
                                $: obj({ "android:scheme": opt(S.String) }),
                              }),
                            ),
                          ),
                        }),
                      ),
                    ),
                  }),
                ),
              }),
            ),
          }),
        }),
      }),
    }),
  }),
});
const root = join(__dirname, "../..");
const cli = createRequire(join(root, "package.json")).resolve("expo/bin/cli");
const mod = S.decodeUnknownSync(S.fromJsonString(NativeProjects))(
  execFileSync("node", [cli, "config", "--type", "introspect", "--json"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
)._internal.modResults;
const schemes = [
  ...new Set([
    ...mod.ios.infoPlist.CFBundleURLTypes.flatMap((t) => t.CFBundleURLSchemes),
    ...mod.android.manifest.manifest.application
      .flatMap((a) => a.activity)
      .flatMap((a) => a["intent-filter"] ?? [])
      .flatMap((f) => f.data ?? [])
      .flatMap((d) => d.$["android:scheme"] ?? []),
  ]),
];
describe("systemPathRedirect", () => {
  it.each([
    ...schemes.flatMap((s) => [
      `${s}:`,
      `${s}:%ZZ%00%E0%A4%A`,
      `${s}://chat/raw-contact-id?secret=s&relay=wss%3A%2F%2Fr`,
    ]),
    "https://linky.fit/chat/raw",
    "unregistered://x/y?z=1",
    "cashu:cashuBo2FteCJodHRwOi8vbG9jYWxob3N0OjMzMzhh",
    "nostr:npub1invalid",
    "nostrconnect://not-a-pubkey?secret=s",
    `nostr:${NPUB}`,
    `linky://add/${NPUB}`,
  ])("consumes %s without reaching the router", (path) => {
    for (const fn of [release, dev]) {
      expect(fn({ path, initial: true })).toBe("/");
      expect(fn({ path, initial: false })).toBeNull();
    }
  });
  it("allows dev client launch only in dev builds", () => {
    expect(dev({ path: DEV_URL, initial: true })).toBe(DEV_URL);
    expect(release({ path: DEV_URL, initial: true })).toBe("/");
    expect(release({ path: DEV_URL, initial: false })).toBeNull();
  });
});
