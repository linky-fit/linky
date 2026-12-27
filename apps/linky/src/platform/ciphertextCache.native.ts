import type { CiphertextCache } from "@linky-fit/linky-core/lib/privateImageMessage";
import { Directory, File, Paths } from "expo-file-system";

const root = new Directory(Paths.cache, "linky.encrypted-files");

export const clearOtherCiphertextCaches = async (owner: string | null) => {
  if (root.exists)
    for (const directory of root.list())
      if (directory.name !== owner) directory.delete();
};

export const ciphertextCache = (
  owner: string,
  limit: number,
): CiphertextCache => {
  const directory = new Directory(root, owner);
  return {
    async read(hash) {
      const file = new File(directory, hash);
      return file.exists ? file.bytes() : undefined;
    },
    async write(hash, bytes) {
      directory.create({ intermediates: true, idempotent: true });
      await new File(directory, hash).write(bytes);
      const files = directory.list().filter((file) => file instanceof File);
      if (files.length <= limit) return;
      const oldest = files
        .map((file) => ({ file, time: file.modificationTime ?? 0 }))
        .sort((a, b) => a.time - b.time);
      for (const { file } of oldest.slice(0, -limit)) file.delete();
    },
  };
};
