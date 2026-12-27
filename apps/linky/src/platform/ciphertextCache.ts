import type { CiphertextCache } from "@linky-fit/linky-core/lib/privateImageMessage";

const prefix = "linky.encrypted-files.";

export const clearOtherCiphertextCaches = async (owner: string | null) => {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && name !== prefix + owner)
      .map((name) => caches.delete(name)),
  );
};

export const ciphertextCache = (
  owner: string,
  limit: number,
): CiphertextCache => ({
  async read(hash) {
    const cache = await caches.open(prefix + owner);
    const response = await cache.match("/" + hash);
    return response ? new Uint8Array(await response.arrayBuffer()) : undefined;
  },
  async write(hash, bytes) {
    const cache = await caches.open(prefix + owner);
    try {
      await cache.put("/" + hash, new Response(new Uint8Array(bytes)));
    } catch (error) {
      if (error instanceof DOMException && error.name === "QuotaExceededError")
        await caches.delete(prefix + owner);
      throw error;
    }
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, -limit).map((key) => cache.delete(key)));
  },
});
