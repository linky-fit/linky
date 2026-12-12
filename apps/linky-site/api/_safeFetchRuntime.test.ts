import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);

it("pins actual Bun TLS connections to the validated address without re-resolving", async () => {
  const dir = await mkdtemp(join(tmpdir(), "linky-pinned-tls-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  try {
    await run(
      "openssl",
      `req -x509 -newkey rsa:2048 -nodes -days 1 -keyout ${key} -out ${cert} -subj /CN=pinning.invalid -addext subjectAltName=DNS:pinning.invalid`.split(
        " ",
      ),
    );
    const fixture = fileURLToPath(
      new URL("../tests/fixtures/pinnedTransport.ts", import.meta.url),
    );
    const { stdout } = await run("bun", [fixture, key, cert], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: cert },
      timeout: 15_000,
    });
    expect(stdout).toContain(
      "Connected to the pinned TLS address with the original hostname verified.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);
