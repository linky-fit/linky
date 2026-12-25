import { parseRestoreInput } from "@linky-fit/linky-core/lib/accountSetup";
import { compactSlip39Input } from "@linky-fit/linky-core/utils/slip39Input";

// Both forms grant full access. Pipe between trusted local tools without terminal output.
if (process.stdin.isTTY || process.stdout.isTTY) {
  throw new Error("Pipe the 20 words in and the compact recovery seed out.");
}

const restored = await parseRestoreInput(await Bun.stdin.text());
if (restored._tag !== "Valid") throw new Error("Invalid recovery seed.");
process.stdout.write(compactSlip39Input(restored.secrets.slip39Seed));
