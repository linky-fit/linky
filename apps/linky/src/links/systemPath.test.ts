import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { systemPathRedirect } from "./systemPath";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const DEV_CLIENT_LAUNCH =
  "exp+linky://expo-development-client/?url=http%3A%2F%2F10.0.0.5%3A8081";
const release = systemPathRedirect(false);
const development = systemPathRedirect(true);

const NativeProjects = Schema.Struct({
  _internal: Schema.Struct({
    modResults: Schema.Struct({
      ios: Schema.Struct({
        infoPlist: Schema.Struct({
          CFBundleURLTypes: Schema.Array(
            Schema.Struct({ CFBundleURLSchemes: Schema.Array(Schema.String) }),
          ),
        }),
      }),
      android: Schema.Struct({
        manifest: Schema.Struct({
          manifest: Schema.Struct({
            application: Schema.Array(
              Schema.Struct({
                activity: Schema.Array(
                  Schema.Struct({
                    "intent-filter": Schema.optional(
                      Schema.Array(
                        Schema.Struct({
                          data: Schema.optional(
                            Schema.Array(
                              Schema.Struct({
                                $: Schema.Struct({
                                  "android:scheme": Schema.optional(
                                    Schema.String,
                                  ),
                                }),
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
const nativeProjects = Schema.decodeUnknownSync(
  Schema.fromJsonString(NativeProjects),
)(
  execFileSync("node", [cli, "config", "--type", "introspect", "--json"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
)._internal.modResults;

const schemes = [
  ...new Set([
    ...nativeProjects.ios.infoPlist.CFBundleURLTypes.flatMap(
      (t) => t.CFBundleURLSchemes,
    ),
    ...nativeProjects.android.manifest.manifest.application
      .flatMap((a) => a.activity)
      .flatMap((a) => a["intent-filter"] ?? [])
      .flatMap((f) => f.data ?? [])
      .flatMap((d) => d.$["android:scheme"] ?? []),
  ]),
];

const expectConsumed = (path: string): void => {
  expect(release({ path, initial: true })).toBe("/");
  expect(release({ path, initial: false })).toBeNull();
  expect(development({ path, initial: true })).toBe("/");
  expect(development({ path, initial: false })).toBeNull();
};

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
  ])("consumes %s without reaching the router", expectConsumed);

  it("allows dev client launch only in dev builds", () => {
    expect(development({ path: DEV_CLIENT_LAUNCH, initial: true })).toBe(
      DEV_CLIENT_LAUNCH,
    );
    expect(release({ path: DEV_CLIENT_LAUNCH, initial: true })).toBe("/");
    expect(release({ path: DEV_CLIENT_LAUNCH, initial: false })).toBeNull();
  });
});
