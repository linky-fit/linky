import { Schema } from "effect";
import { JWT } from "google-auth-library";

const edits =
  "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/fit.linky.app/edits";
const editSchema = Schema.Struct({ id: Schema.NonEmptyString });
const trackSchema = Schema.Struct({
  track: Schema.Literal("beta"),
  releases: Schema.Array(
    Schema.Struct({
      status: Schema.String,
      versionCodes: Schema.Array(
        Schema.String.check(Schema.isPattern(/^\d+$/)),
      ),
    }),
  ),
});

type Request = (
  method: "POST" | "GET" | "PUT" | "DELETE",
  url: string,
  data?: Record<string, unknown>,
) => Promise<unknown>;

export async function publish(
  request: Request,
  code: string,
  version: string,
  releaseNotes: { language: string; text: string }[],
) {
  const { id } = Schema.decodeUnknownSync(editSchema)(
    await request("POST", edits, {}),
  );
  const edit = `${edits}/${encodeURIComponent(id)}`;
  const beta = `${edit}/tracks/beta`;
  const { releases } = Schema.decodeUnknownSync(trackSchema)(
    await request("GET", beta),
  );

  const matches = (release: (typeof releases)[number]) =>
    release.versionCodes.length === 1 && release.versionCodes[0] === code;
  if (
    releases.some((r) => r.versionCodes.some((v) => Number(v) > Number(code)))
  ) {
    throw new Error("A newer version already exists on Google Play");
  }
  if (releases.some((r) => r.status === "completed" && matches(r))) {
    await request("DELETE", edit);
    return;
  }
  const pending = releases.filter((r) => r.status !== "completed");
  if (
    pending.length !== 1 ||
    pending[0].status !== "draft" ||
    !matches(pending[0])
  ) {
    throw new Error(
      "Expected the matching open testing draft and no concurrent rollout",
    );
  }

  await request("PUT", beta, {
    track: "beta",
    releases: [
      {
        name: version,
        status: "completed",
        versionCodes: [code],
        releaseNotes,
      },
    ],
  });
  await request("POST", `${edit}:commit`);
}

function googlePlayClient() {
  const credentials = Schema.fromJsonString(
    Schema.Struct({
      client_email: Schema.NonEmptyString,
      private_key: Schema.NonEmptyString,
    }),
  );
  const account = Schema.decodeUnknownOption(credentials)(
    Bun.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON,
  );
  if (account._tag === "None")
    throw new Error("Invalid Google Play service account");
  const client = new JWT({
    email: account.value.client_email,
    key: account.value.private_key,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  const request: Request = async (method, url, data) => {
    try {
      return (
        await client.request<unknown>({
          method,
          url,
          ...(data && { data }),
          timeout: 60_000,
        })
      ).data;
    } catch (error) {
      // Google client errors can include the authorization headers.
      const status =
        error instanceof Error && "status" in error ? error.status : "unknown";
      throw new Error(`Google Play ${method} ${url} failed (status ${status})`);
    }
  };
  return request;
}

if (import.meta.main) {
  const { VERSION_CODE, RELEASE_TAG, RUNNER_TEMP } = Bun.env;
  if (!VERSION_CODE || !RELEASE_TAG?.startsWith("linky-v") || !RUNNER_TEMP) {
    throw new Error("Missing Google Play release inputs");
  }
  const notes = await Promise.all(
    ["en-US", "cs-CZ"].map(async (language) => ({
      language,
      text: (await Bun.file(`${RUNNER_TEMP}/notes/${language}`).text()).trim(),
    })),
  );
  await publish(
    googlePlayClient(),
    VERSION_CODE,
    RELEASE_TAG.slice("linky-v".length),
    notes,
  );
}
