import { $, file } from "bun";
import { basename } from "node:path";

function singleApk(names: string[]) {
  const apks = names.filter(
    (name) => name.endsWith(".apk") && !basename(name).startsWith("._"),
  );
  if (apks.length !== 1)
    throw new Error("Expected exactly one APK in EAS artifacts");
  return apks[0];
}

export async function extractApk(source: string, output: string) {
  const archive = file(source);
  if ((await archive.slice(0, 2).text()) === "PK") {
    const names = (await $`unzip -Z1 ${source}`.text()).split("\n");
    if (names.includes("AndroidManifest.xml")) {
      await Bun.write(output, archive);
    } else {
      const apk = singleApk(names);
      await $`unzip -p ${source} ${apk} > ${output}`;
    }
    return;
  }
  const files = await new Bun.Archive(await archive.bytes()).files("**/*.apk");
  const apk = singleApk([...files.keys()]);
  await Bun.write(output, files.get(apk)!);
}

if (import.meta.main) await extractApk(Bun.argv[2], Bun.argv[3]);
