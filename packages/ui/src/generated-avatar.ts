import { createAvatar } from "@dicebear/core";
import * as lorelei from "@dicebear/lorelei";

const prefix = "https://api.dicebear.com/9.x/lorelei/svg?";
const background = "b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf";

/** Render only Linky's Lorelei preset locally. Other styles and custom options belong to their host. */
export function generatedAvatar(uri: string) {
  if (!uri.startsWith(prefix)) return null;
  const params = new URLSearchParams(uri.slice(prefix.length));
  const seed = params.get("seed");
  if (
    !seed ||
    params.get("backgroundColor") !== background ||
    Array.from(params).length !== 2
  )
    return null;
  return createAvatar(lorelei, {
    seed,
    backgroundColor: background.split(","),
  }).toString();
}
