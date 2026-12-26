import { getFirstQueryValue, type ApiRequest } from "./_npubcash.js";
import { loadProfilePicture, profileCacheControl } from "./_profilePage.js";

interface PictureResponse {
  status: (code: number) => { send: (body: string | Buffer) => void };
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: ApiRequest, res: PictureResponse) {
  const picture = await loadProfilePicture(
    getFirstQueryValue(req.query?.id) ?? "",
  );
  if (!picture) {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).send("Profile picture not found");
    return;
  }

  res.setHeader("Content-Type", picture.contentType);
  res.setHeader("Cache-Control", profileCacheControl(picture.complete));
  res.status(200).send(picture.bytes);
}
