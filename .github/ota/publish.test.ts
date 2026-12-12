import { expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publish } from "./publish";
import { RequestedPlatform } from "./src/lib/expoConfig";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const runtime = "a".repeat(40);
const sha = "b".repeat(40);
const branches = ["nightly", "production"] as const;

for (const scenario of [
  "publish",
  "unchanged",
  "wrong branch",
  "wrong bundle",
  "wrong config",
  "wrong runtime",
  "unsigned",
]) {
  test.each(branches)(`%s: ${scenario}`, async (branch) => {
    const dir = await mkdtemp(join(tmpdir(), "ota-"));
    await writeFile(
      join(dir, "metadata.json"),
      JSON.stringify({
        version: 0,
        bundler: "metro",
        fileMetadata: { android: { bundle: "index.hbc", assets: [] } },
      }),
    );
    await writeFile(join(dir, "index.hbc"), "test bundle");
    await writeFile(join(dir, "expoConfig.json"), "{}");
    let manifest = "";
    let uploaded = false;
    let signed = false;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const { pathname, origin } = new URL(request.url);
        if (pathname === `/requestUploadUrl/${branch}`) {
          if (scenario === "unchanged")
            return new Response(null, { status: 406 });
          const { files } = await request.json();
          const launchAsset = files.find(
            (f: { role: string }) => f.role === "launch",
          );
          if (scenario === "wrong bundle") launchAsset.hash = "wrong";
          manifest = JSON.stringify({
            runtimeVersion:
              scenario === "wrong runtime" ? "b".repeat(40) : runtime,
            launchAsset,
            assets: [],
            metadata: {
              branch: scenario === "wrong branch" ? "wrong" : branch,
            },
            extra: {
              expoClient: scenario === "wrong config" ? { changed: true } : {},
              branch,
            },
          });
          return Response.json({
            updateId: "123",
            uploadRequests: [
              {
                requestUploadUrl: origin + "/uploadLocalFile",
                fileName: "index.hbc",
                originalFileName: "index.hbc",
                filePath: "index.hbc",
              },
            ],
          });
        }
        if (pathname === "/uploadLocalFile") {
          const file = (await request.formData()).get("index.hbc");
          uploaded =
            file instanceof File && (await file.text()) === "test bundle";
          return new Response();
        }
        if (pathname === `/markUpdateAsUploaded/${branch}` && uploaded) {
          if (scenario === "unsigned")
            return Response.json({ updateUUID: "test-id" });
          const text = await request.text();
          if (!text)
            return Response.json(
              { updateId: "123", body: manifest },
              { status: 428 },
            );
          const { signature, body } = JSON.parse(text);
          signed =
            body === manifest &&
            verify(
              "sha256",
              Buffer.from(body),
              publicKey,
              Buffer.from(signature, "base64"),
            );
          return Response.json({ updateUUID: "test-id" });
        }
        return new Response(null, { status: 400 });
      },
    });
    try {
      const result = publish({
        branch,
        base: server.url.origin,
        token: "test",
        platform: RequestedPlatform.Android,
        runtime,
        sha,
        dir,
        privateKey,
      });
      if (scenario.startsWith("wrong") || scenario === "unsigned")
        await expect(result).rejects.toThrow();
      else expect(await result).toBe(scenario === "publish" ? "test-id" : null);
      expect(signed).toBe(scenario === "publish");
    } finally {
      server.stop(true);
      await rm(dir, { recursive: true, force: true });
    }
  });
}
