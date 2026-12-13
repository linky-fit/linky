import { themes } from "@linky-fit/ui/tokens";
import { linkyUi } from "@linky-fit/ui/vite";
import react from "@vitejs/plugin-react-swc";
import { readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import type { DemoAuthRequest } from "./api/_demoAuth.js";
import { parseJsonObject, type ApiResponse } from "./api/_npubcash.js";
import * as P from "./api/_profilePage.js";
import demoAuthChallenge from "./api/demo-auth/challenge.js";
import demoAuthReceive from "./api/demo-auth/receive.js";
import demoAuthVerify from "./api/demo-auth/verify.js";
import linkauthDomain from "./api/linkauth.js";
import lnurlpHandler from "./api/lnurlp.js";
import {
  absolutePreviewImages,
  deploymentOrigin,
} from "./build/previewImages.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const resPath = (...p: string[]) => path.resolve(dir, ...p);
const blogInputs = Object.fromEntries(
  readdirSync(resPath("blog"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map(({ name }) => [`blog/${name}`, resPath("blog", name, "index.html")]),
);
const apiHandlers: Record<
  string,
  (req: DemoAuthRequest, res: ApiResponse) => unknown
> = {
  "/api/lnurlp": lnurlpHandler,
  "/api/demo-auth/challenge": demoAuthChallenge,
  "/api/demo-auth/receive": demoAuthReceive,
  "/api/demo-auth/verify": demoAuthVerify,
  "/.well-known/linkauth.json": linkauthDomain,
};

const apiMiddleware = async (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => {
  const url = new URL(req.url ?? "", "http://localhost");
  const handler = apiHandlers[url.pathname];
  if (!handler) return next();
  let body: Record<string, unknown> | undefined;
  if (req.method === "POST") {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    body = parseJsonObject(Buffer.concat(chunks).toString("utf8")) ?? undefined;
  }
  await handler(
    {
      method: req.method ?? "",
      headers: req.headers,
      query: Object.fromEntries(url.searchParams),
      body,
    },
    {
      setHeader: (n, v) => void res.setHeader(n, v),
      status: (code) => {
        res.statusCode = code;
        return {
          json: (b) => {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(b));
          },
          send: (b) => void res.end(b),
        };
      },
    },
  );
};

const profileMiddleware =
  (loadTemplate: (url: string) => Promise<string>) =>
  async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? "", `http://${req.headers.host}`);
    const [, id, picturePath] =
      /^\/p\/([^/]+)(\/picture)?$/.exec(url.pathname) ?? [];
    if (!id) return next();
    if (picturePath) {
      const pic = await P.loadProfilePicture(decodeURIComponent(id));
      res.statusCode = pic ? 200 : 404;
      if (pic) res.setHeader("Content-Type", pic.contentType);
      return void res.end(pic?.bytes);
    }
    const profile = await P.loadSharedProfile(decodeURIComponent(id));
    res.statusCode = profile ? 200 : 404;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      P.renderProfilePage(await loadTemplate(url.pathname), profile, url.href),
    );
  };

const sitePlugins = (): Plugin => ({
  name: "linky-site",
  transformIndexHtml: (html) => ({
    html: absolutePreviewImages(html, deploymentOrigin(process.env)),
    tags: [
      {
        tag: "script",
        injectTo: "head",
        children: `try{const s=localStorage.getItem("linky.color_mode"),m=s==="light"||s==="dark"?s:matchMedia("(prefers-color-scheme: light)").matches?"light":"dark",b=${JSON.stringify({ light: themes.light.background, dark: themes.dark.background })}[m];document.documentElement.style.colorScheme=m;document.documentElement.style.backgroundColor=b;document.querySelector('meta[name="theme-color"]')?.setAttribute("content",b)}catch{}`,
      },
    ],
  }),
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? "";
      if (/^\/(cashu|follow-us|demo\/auth|blog(\/[\w-]+)?)$/u.test(url)) {
        res.statusCode = 302;
        res.setHeader("Location", `${url}/`);
        return void res.end();
      }
      next();
    });
    server.middlewares.use(apiMiddleware);
    server.middlewares.use(
      profileMiddleware((u) =>
        server.transformIndexHtml(
          u,
          readFileSync(resPath("p/index.html"), "utf8"),
        ),
      ),
    );
  },
  configurePreviewServer(server) {
    server.middlewares.use(apiMiddleware);
    server.middlewares.use(
      profileMiddleware(async () =>
        readFileSync(resPath("dist/p/index.html"), "utf8"),
      ),
    );
  },
});

export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, dir, "LINKY_DEMO_AUTH_"));
  return {
    build: {
      rollupOptions: {
        input: {
          ...blogInputs,
          blog: resPath("blog/index.html"),
          cashu: resPath("cashu/index.html"),
          demoAuth: resPath("demo/auth/index.html"),
          followUs: resPath("follow-us/index.html"),
          main: resPath("index.html"),
          privacy: resPath("privacy.html"),
          profile: resPath("p/index.html"),
        },
      },
    },
    plugins: [linkyUi(), react(), sitePlugins()],
  };
});
