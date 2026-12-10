import { makeIdentity } from "@linky-fit/linkstr/testing";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { uploadToBlossom } from "./blossom";

const SERVER = "https://blossom.example";
const image = { bytes: new Uint8Array([1, 2, 3]), type: "image/webp" };
const hash = bytesToHex(sha256(image.bytes));

const answering =
  (response: Response, requests: Request[] = []): typeof fetch =>
  (input, init) => {
    requests.push(new Request(input, init));
    return Promise.resolve(response);
  };

describe("a Blossom upload", () => {
  it("rejects a server that stored another blob or answers without https", async () => {
    const { secretKey } = makeIdentity();
    await expect(
      uploadToBlossom(
        image,
        secretKey,
        SERVER,
        answering(
          Response.json({ sha256: "00", url: "https://blossom.primal.net/00" }),
        ),
      ),
    ).rejects.toThrow("another blob");
    await expect(
      uploadToBlossom(
        image,
        secretKey,
        SERVER,
        answering(
          Response.json({
            sha256: hash,
            url: `http://blossom.primal.net/${hash}`,
          }),
        ),
      ),
    ).rejects.toThrow();
  });
});
