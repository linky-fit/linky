import * as N from "./_npubcash.js";
import { loadSharedProfile, renderProfilePage } from "./_profilePage.js";
import { safeFetch } from "./_safeFetch.js";

export default async function handler(req: N.ApiRequest, res: N.ApiResponse) {
  const [id, origin] = [
    N.getFirstQueryValue(req.query?.id) ?? "",
    N.getPublicOrigin(req),
  ];
  const [profile, template] = await Promise.all([
    loadSharedProfile(id),
    // The static `/p/` page carries the hashed asset names of this deployment.
    safeFetch(new URL("/p/", origin)).then(
      (p) => (p.status === 200 ? p.text : null),
      () => null,
    ),
  ]);
  if (!template) return res.status(502).send("Profile page unavailable");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Cache-Control",
    profile
      ? "public, s-maxage=600, stale-while-revalidate=86400"
      : "public, s-maxage=60",
  );
  res
    .status(profile ? 200 : 404)
    .send(
      renderProfilePage(
        template,
        profile,
        `${origin}/p/${encodeURIComponent(id)}`,
      ),
    );
}
