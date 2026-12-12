// Runs beside the pinned eoas sources. The regular CLI runs Expo config and
// Metro in the signing process; this job consumes their output as data only.
import { createPrivateKey, X509Certificate, type KeyObject } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  buildUploadFiles,
  computeFilesRequests,
  NoChangesDetectedError,
  requestUploadUrls,
  resolveUploadRequests,
} from "./src/lib/assets";
import {
  expectManifestOf,
  postWithPublisherSignature,
} from "./src/lib/publisherSigning";
import { readUpdateUUID } from "./src/lib/updateMetadata";
import { RequestedPlatform } from "./src/lib/expoConfig";
import mime from "mime";

const app = "https://ota.linky.fit/fc86886c-fd6f-440a-bbd2-8ffb104d938b";

export async function publish({
  branch,
  base,
  token,
  platform,
  runtime,
  sha,
  dir,
  privateKey,
}: {
  branch: "nightly" | "production";
  base: string;
  token: string;
  platform: RequestedPlatform.Android | RequestedPlatform.Ios;
  runtime: string;
  sha: string;
  dir: string;
  privateKey: KeyObject;
}) {
  const manifest = await computeFilesRequests(
    dirname(dir),
    basename(dir),
    platform,
  );
  const files = buildUploadFiles(manifest, platform);
  const upload = await requestUploadUrls({
    requestUploadUrl: `${base}/requestUploadUrl/${branch}`,
    auth: { token },
    body: { files },
    runtimeVersion: runtime,
    platform,
    commitHash: sha,
    branch,
  }).catch((error) => {
    if (error instanceof NoChangesDetectedError) return null;
    throw error;
  });
  if (!upload) return null;

  const auth = { Authorization: `Bearer ${token}` };
  const requests = await resolveUploadRequests({
    uploadRequests: upload.uploadRequests,
    exportDir: dir,
    manifest,
  });
  for (const { item, absolutePath, manifestEntry } of requests) {
    const file = Bun.file(absolutePath);
    const local = item.requestUploadUrl === `${base}/uploadLocalFile`;
    const form = new FormData();
    if (local) form.append(item.fileName, file, item.fileName);
    const headers = local
      ? { ...item.headers, ...auth }
      : {
          "Content-Type":
            mime.getType(manifestEntry.ext) ?? "application/octet-stream",
          ...item.headers,
        };
    const response = await fetch(item.requestUploadUrl, {
      method: "PUT",
      redirect: "error",
      headers,
      body: local ? form : file,
    }).catch(() => {
      throw new Error("OTA file upload failed");
    });
    if (!response.ok) throw new Error(`Upload failed (${response.status})`);
  }

  const url = new URL(`${base}/markUpdateAsUploaded/${branch}`);
  url.search = new URLSearchParams({
    platform,
    runtimeVersion: runtime,
    updateId: upload.updateId,
  }).toString();
  const checkFiles = expectManifestOf(runtime, files);
  let checked = false;
  const response = await postWithPublisherSignature(
    url.href,
    auth,
    privateKey,
    (body) => {
      checkFiles(body);
      const check = Bun.spawnSync(
        [
          "jq",
          "-e",
          "--slurpfile",
          "config",
          `${dir}/expoConfig.json`,
          "--arg",
          "branch",
          branch,
          ".metadata.branch == $branch and .extra.branch == $branch and .extra.expoClient == $config[0]",
        ],
        {
          env: { PATH: process.env.PATH },
          stdin: Buffer.from(body),
          stdout: "ignore",
          stderr: "ignore",
        },
      );
      if (!check.success)
        throw new Error("Unexpected OTA branch or Expo config");
      checked = true;
    },
  );
  if (response.status === 406) return null;
  if (!response.ok || !checked)
    throw new Error("xprem did not accept a publisher-signed manifest");
  const id = await readUpdateUUID(response);
  if (!id) throw new Error("Missing published update ID");
  return id;
}

if (import.meta.main) {
  const { EOO_TOKEN, OTA_SIGNING_KEY, RELEASE_SHA, GITHUB_STEP_SUMMARY } =
    process.env;
  const [branch, platform, runtime, dir, cert] = process.argv.slice(2);
  if (
    (branch !== "nightly" && branch !== "production") ||
    !EOO_TOKEN ||
    !OTA_SIGNING_KEY ||
    !RELEASE_SHA ||
    !GITHUB_STEP_SUMMARY ||
    (platform !== RequestedPlatform.Android &&
      platform !== RequestedPlatform.Ios) ||
    !/^[0-9a-f]{40}$/.test(runtime) ||
    !/^[0-9a-f]{40}$/.test(RELEASE_SHA)
  )
    throw new Error("Invalid OTA publishing inputs");
  const privateKey = createPrivateKey(OTA_SIGNING_KEY);
  if (!new X509Certificate(readFileSync(cert)).checkPrivateKey(privateKey))
    throw new Error("OTA key does not match Linky's certificate");
  const id = await publish({
    branch,
    base: app,
    token: EOO_TOKEN,
    platform,
    runtime,
    sha: RELEASE_SHA,
    dir,
    privateKey,
  });
  appendFileSync(
    GITHUB_STEP_SUMMARY,
    `${platform} · ${RELEASE_SHA} · runtime ${runtime} · ${id ?? "unchanged"}\n`,
  );
}
