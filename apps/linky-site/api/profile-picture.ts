import { getFirstQueryValue, type ApiRequest } from "./_npubcash.js";
import { loadProfilePicture } from "./_profilePage.js";

export default async function handler(
  req: ApiRequest,
  res: {
    status: (c: number) => { send: (b: string | Buffer) => void };
    setHeader: (n: string, v: string) => void;
  },
) {
  const picture = await loadProfilePicture(
    getFirstQueryValue(req.query?.id) ?? "",
  );
  if (!picture) return res.status(404).send("Profile picture not found");
  res.setHeader("Content-Type", picture.contentType);
  res.setHeader(
    "Cache-Control",
    "public, s-maxage=600, stale-while-revalidate=86400",
  );
  res.status(200).send(picture.bytes);
}
