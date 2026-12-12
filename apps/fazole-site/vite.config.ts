import { linkyUi } from "@linky-fit/ui/vite";
import react from "@vitejs/plugin-react-swc";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const url = (
    loadEnv(mode, process.cwd(), "VITE_").VITE_SITE_URL || "https://fazole.fit"
  ).replace(/\/$/u, "");
  return {
    plugins: [
      linkyUi(),
      react(),
      {
        name: "site-url",
        transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", url),
      },
      {
        name: "contact-api",
        configureServer(server) {
          server.middlewares.use("/api/contact", (req, res) => {
            void (async () => {
              const chunks: Buffer[] = [];
              for await (const c of req)
                chunks.push(typeof c === "string" ? Buffer.from(c) : c);
              const headers = new Headers();
              for (const [k, v] of Object.entries(req.headers))
                if (typeof v === "string") headers.set(k, v);
              const method = req.method ?? "GET";
              const { handleContactRequest } = await import("./api/contact.ts");
              const r = await handleContactRequest(
                new Request("http://localhost/api/contact", {
                  method,
                  headers,
                  body: method === "POST" ? Buffer.concat(chunks) : null,
                }),
              );
              res.statusCode = r.status;
              r.headers.forEach((v, k) => res.setHeader(k, v));
              res.end(Buffer.from(await r.arrayBuffer()));
            })().catch((e: unknown) => {
              res.statusCode = 500;
              res.end(String(e));
            });
          });
        },
      },
    ],
    server: { port: 5300, strictPort: true },
    preview: { port: 5300, strictPort: true },
  };
});
