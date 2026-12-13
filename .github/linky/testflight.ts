import { Schema } from "effect";
import { createPrivateKey, sign } from "node:crypto";
import eas from "../../apps/linky/eas.json";

const builds = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      attributes: Schema.Struct({ processingState: Schema.String }),
    }),
  ),
});
const localizations = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      attributes: Schema.Struct({
        locale: Schema.String,
        whatsNew: Schema.NullOr(Schema.String),
      }),
    }),
  ),
});

type Request = (
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
) => Promise<unknown>;

export async function publish(
  request: Request,
  version: string,
  number: string,
  notes: Record<string, string>,
) {
  const query = new URLSearchParams({
    "filter[app]": eas.submit.production.ios.ascAppId,
    "filter[preReleaseVersion.platform]": "IOS",
    "filter[preReleaseVersion.version]": version,
    "filter[version]": number,
  });
  const { data } = Schema.decodeUnknownSync(builds)(
    await request("GET", `builds?${query}`),
  );
  if (data.length > 1) throw new Error("Ambiguous TestFlight build");
  const [build] = data;
  if (!build || build.attributes.processingState === "PROCESSING") return false;
  if (build.attributes.processingState !== "VALID")
    throw new Error(`TestFlight build is ${build.attributes.processingState}`);

  const type = "betaBuildLocalizations";
  const existing = Schema.decodeUnknownSync(localizations)(
    await request(
      "GET",
      `builds/${encodeURIComponent(build.id)}/${type}?limit=200`,
    ),
  );
  for (const [locale, whatsNew] of Object.entries(notes)) {
    const current = existing.data.find(
      (item) => item.attributes.locale === locale,
    );
    if (current?.attributes.whatsNew === whatsNew) continue;
    if (current) {
      await request("PATCH", `${type}/${encodeURIComponent(current.id)}`, {
        data: { type, id: current.id, attributes: { whatsNew } },
      });
    } else {
      await request("POST", type, {
        data: {
          type,
          attributes: { locale, whatsNew },
          relationships: { build: { data: { type: "builds", id: build.id } } },
        },
      });
    }
  }
  return true;
}

function appleClient(issuer: string, kid: string, pem: string): Request {
  const key = createPrivateKey(pem);
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", kid, typ: "JWT" });
  return async (method, path, body) => {
    const iat = Math.floor(Date.now() / 1000);
    const claims = encode({
      iss: issuer,
      iat,
      exp: iat + 300,
      aud: "appstoreconnect-v1",
    });
    const input = `${header}.${claims}`;
    const signature = sign("sha256", Buffer.from(input), {
      key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const response = await fetch(
      `https://api.appstoreconnect.apple.com/v1/${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${input}.${signature}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok)
      throw new Error(
        `App Store Connect ${method} ${path} failed (status ${response.status})`,
      );
    if (method === "GET") return response.json();
  };
}

if (import.meta.main) {
  const {
    ASC_ISSUER_ID,
    ASC_KEY_ID,
    ASC_PRIVATE_KEY,
    RELEASE_TAG,
    BUILD_NUMBER,
    RUNNER_TEMP,
  } = Bun.env;
  if (!ASC_ISSUER_ID || !ASC_KEY_ID || !ASC_PRIVATE_KEY)
    throw new Error("Missing App Store Connect team key");
  if (!RELEASE_TAG?.startsWith("linky-v") || !BUILD_NUMBER || !RUNNER_TEMP)
    throw new Error("Missing TestFlight release inputs");
  const request = appleClient(ASC_ISSUER_ID, ASC_KEY_ID, ASC_PRIVATE_KEY);
  const read = async (locale: string) =>
    (await Bun.file(`${RUNNER_TEMP}/notes/${locale}`).text()).trim();
  const notes = { "en-US": await read("en-US"), cs: await read("cs-CZ") };
  for (let attempt = 0; attempt < 60; attempt++) {
    if (
      await publish(
        request,
        RELEASE_TAG.slice("linky-v".length),
        BUILD_NUMBER,
        notes,
      )
    )
      process.exit(0);
    console.log(
      `Waiting for Apple to process ${RELEASE_TAG} (${BUILD_NUMBER})`,
    );
    await Bun.sleep(30000);
  }
  throw new Error("Timed out waiting for TestFlight processing");
}
