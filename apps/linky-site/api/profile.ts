import {
  getFirstQueryValue,
  getPublicOrigin,
  type ApiRequest,
  type ApiResponse,
} from "./_npubcash.js";
import {
  loadSharedProfile,
  profileCacheControl,
  renderProfilePage,
} from "./_profilePage.js";
import { safeFetch } from "./_safeFetch.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const id = getFirstQueryValue(req.query?.id) ?? "";
  const origin = getPublicOrigin(req);
  const [shared, template] = await Promise.all([
    loadSharedProfile(id),
    // The static `/p/` page carries the hashed asset names of this deployment.
    safeFetch(new URL("/p/", origin)).then(
      (page) => (page.status === 200 ? page.text : null),
      () => null,
    ),
  ]);
  if (!template) {
    res.status(502).send("Profile page unavailable");
    return;
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Cache-Control",
    profileCacheControl(shared?.complete ?? false),
  );
  res
    .status(shared ? 200 : 404)
    .send(
      renderProfilePage(
        template,
        shared?.profile ?? null,
        `${origin}/p/${encodeURIComponent(id)}`,
      ),
    );
}
