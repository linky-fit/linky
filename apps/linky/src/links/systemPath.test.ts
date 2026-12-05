import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { systemPathRedirect } from "./systemPath";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const LONG = "A".repeat(200_000);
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

/** The Info.plist and AndroidManifest.xml prebuild would write, as `expo config --type introspect` computes them. */
const readNativeProjects = () => {
  const projectRoot = join(__dirname, "../..");
  const cli = createRequire(join(projectRoot, "package.json")).resolve(
    "expo/bin/cli",
  );
  const output = execFileSync(
    "node",
    [cli, "config", "--type", "introspect", "--json"],
    { cwd: projectRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return Schema.decodeUnknownSync(Schema.fromJsonString(NativeProjects))(output)
    ._internal.modResults;
};

const malformed = (scheme: string): readonly string[] => [
  `${scheme}:`,
  `${scheme}://`,
  `${scheme}:${LONG}`,
  `${scheme}://${LONG}`,
  `${scheme}:%ZZ%00%E0%A4%A`,
  `${scheme}://%%%25%F0%9F`,
  `${scheme.toUpperCase()}:junk`,
  `${scheme}://chat/raw-contact-id?secret=s&relay=wss%3A%2F%2Fr`,
  `${scheme}:///wallet/send?invoice=lnbc1#fragment`,
];

const expectConsumed = (path: string): void => {
  expect(release({ path, initial: true })).toBe("/");
  expect(release({ path, initial: false })).toBeNull();
  expect(development({ path, initial: true })).toBe("/");
  expect(development({ path, initial: false })).toBeNull();
};

const nativeProjects = readNativeProjects();
const iosSchemes = nativeProjects.ios.infoPlist.CFBundleURLTypes.flatMap(
  (type) => type.CFBundleURLSchemes,
);
const androidSchemes = nativeProjects.android.manifest.manifest.application
  .flatMap((application) => application.activity)
  .flatMap((activity) => activity["intent-filter"] ?? [])
  .flatMap((filter) => filter.data ?? [])
  .flatMap((data) => data.$["android:scheme"] ?? []);

describe("a URL the system opens the app with", () => {
  it("knows every scheme the native projects register", () => {
    expect(iosSchemes).toEqual([
      "linky",
      "nostr",
      "cashu",
      "nostrconnect",
      "fit.linky.expo.dev",
      "exp+linky",
    ]);
    expect(androidSchemes).toEqual([
      "linky",
      "nostr",
      "cashu",
      "nostrconnect",
      "exp+linky",
    ]);
  });

  it.each([...new Set([...iosSchemes, ...androidSchemes])].flatMap(malformed))(
    "never reaches the router through a scheme the native projects register: %#",
    expectConsumed,
  );

  it.each(["https://linky.fit/chat/raw", "unregistered://x/y?z=1"])(
    "never reaches the router with a scheme nobody registered: %s",
    expectConsumed,
  );

  it.each([
    "cashu:cashuBo2FteCJodHRwOi8vbG9jYWxob3N0OjMzMzhh",
    "nostr:npub1invalid",
    "nostr:nevent1qqs",
    "nostrconnect://not-a-pubkey?secret=s",
    "linky://chat/",
  ])("drops the truncated or invalid %s", expectConsumed);

  it("consumes a valid link the shell then takes from the system", () => {
    expectConsumed(`nostr:${NPUB}`);
    expectConsumed(`linky://add/${NPUB}`);
  });

  it("lets the development client's launch handoff through only in a development build", () => {
    expect(development({ path: DEV_CLIENT_LAUNCH, initial: true })).toBe(
      DEV_CLIENT_LAUNCH,
    );
    expect(release({ path: DEV_CLIENT_LAUNCH, initial: true })).toBe("/");
    expect(release({ path: DEV_CLIENT_LAUNCH, initial: false })).toBeNull();
  });

  it("leaves a path of the app's own to the router", () => {
    expect(release({ path: "/wallet", initial: true })).toBe("/wallet");
  });
});
