import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";

const makePdf = () => {
  const s = "BT /F1 24 Tf 40 100 Td (Private attachment smoke) Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${s.length} >>\nstream\n${s}\nendstream`,
  ];
  let doc = "%PDF-1.4\n";
  const offs = [0];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(doc));
    doc += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(doc);
  const rows = offs
    .slice(1)
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("");
  return Buffer.from(
    `${doc}xref\n0 ${offs.length}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${offs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
};

h.test(
  "private images and PDFs reach a peer, decrypt, save and share with seen receipts",
  async ({ bootAccount: boot }, info) => {
    const blobs = new Map<string, Buffer>();
    const setup = (p: Page) =>
      p.addInitScript(() => {
        localStorage.setItem("linky.seen_receipts_enabled_at_sec.v1", "1");
        Object.defineProperty(navigator, "canShare", { value: () => true });
        Object.defineProperty(navigator, "share", {
          value: async (data: ShareData) => {
            const f = data.files?.[0];
            if (!f) throw new Error("Expected a shared file");
            const bytes = Array.from(new Uint8Array(await f.arrayBuffer()));
            sessionStorage.setItem(
              "e2e.shared-file",
              JSON.stringify({ name: f.name, type: f.type, bytes }),
            );
          },
        });
      });
    const [tx, rx] = await h.pair(
      boot,
      "attachment sender",
      "attachment receiver",
      { blossom: blobs, setup },
    );
    const png = await h.makeTestPng(tx.page, "#3498db", 64, 64);
    const imgSel = '[aria-label="Open image"] img';
    const files = [
      {
        name: "smoke.png",
        mimeType: "image/png",
        buffer: png,
        sel: imgSel,
        extra: { name: "companion.png", mimeType: "image/png", buffer: png },
      },
      {
        name: "keyboard-paste.png",
        mimeType: "image/png",
        buffer: png,
        sel: imgSel,
      },
      {
        name: "smoke.pdf",
        mimeType: "application/pdf",
        buffer: makePdf(),
        sel: '[aria-label="Open PDF"] img',
      },
    ];
    for (const f of files) {
      const ed = h.visible(tx.page, "chat-input");
      const inMsgs = h.msgDir(rx.page, "in");
      const prevIds = await inMsgs.evaluateAll((xs) =>
        xs.map((e) => e.getAttribute("data-message-id")),
      );
      const newMsgs = rx.page.locator(
        `[data-testid="chat-message"][data-direction="in"]${prevIds.map((id) => `:not([data-message-id="${id}"])`).join("")}`,
      );
      const paste = f.name === "keyboard-paste.png";
      if (paste) {
        await tx.page.bringToFront();
        await ed.fill("Keep this draft");
        await tx.context.grantPermissions([
          "clipboard-read",
          "clipboard-write",
        ]);
        await tx.page.evaluate(async (bytes) => {
          Reflect.deleteProperty(navigator, "clipboard");
          await navigator.clipboard.write([
            new ClipboardItem({
              "image/png": new Blob([new Uint8Array(bytes)], {
                type: "image/png",
              }),
            }),
          ]);
        }, Array.from(f.buffer));
        await ed.press("ControlOrMeta+V");
      } else {
        await h.pickFile(tx.page, h.btn(tx.page, "Add image or PDF"), [
          { name: f.name, mimeType: f.mimeType, buffer: f.buffer },
          ...(f.extra ? [f.extra] : []),
        ]);
      }
      const staged = f.extra ? 2 : 1;
      await h.cnt(
        tx.page.getByRole("button", { name: /^Remove attachment: / }),
        staged,
      );
      await expect(ed).toHaveValue(paste ? "Keep this draft" : "");
      await h.visible(tx.page, "chat-send").click();
      await h.cnt(inMsgs, prevIds.length + staged + (paste ? 1 : 0));
      await h.cnt(tx.page.getByRole("group", { name: "Attachments" }), 0);
      await expect(ed).toHaveValue("");
      const atts = newMsgs.filter({ has: rx.page.locator(f.sel) });
      await h.cnt(atts, staged);
      if (f.extra) await h.see(atts.nth(1).locator(f.sel));
      if (paste) await h.cnt(newMsgs.filter({ hasText: "Keep this draft" }), 1);
      const msg = atts.first();
      await h.see(msg.locator(f.sel));
      await h.imgLoaded(msg.locator(f.sel));
      await h.attr(h.msgDir(tx.page, "out").last(), "data-seen", "true");
      if (f.mimeType !== "application/pdf") {
        await msg.getByRole("button", { name: "Open image" }).click();
        const v = rx.page.getByTestId("attachment-viewer");
        await h.see(v);
        expect(
          await v.evaluate(
            (el) => !document.getElementById("root")?.contains(el),
          ),
        ).toBe(true);
        expect(
          await rx.page.evaluate(() => {
            const vw = document.querySelector(
              '[data-testid="attachment-viewer"]',
            );
            return ['[role="banner"]', '[data-testid="chat-compose"]'].every(
              (sel) => {
                const el = document.querySelector(sel);
                if (!el) return true;
                const r = el.getBoundingClientRect();
                return Boolean(
                  vw?.contains(
                    document.elementFromPoint(
                      r.left + r.width / 2,
                      r.top + r.height / 2,
                    ),
                  ),
                );
              },
            );
          }),
        ).toBe(true);
        await v.getByRole("button", { name: "Back to chat" }).click();
        await h.cnt(v, 0);
      }
      await msg.getByTestId("chat-bubble").click({ button: "right" });
      const dlEv = rx.page.waitForEvent("download");
      await h.msgAct(rx.page, /^(Save|Save to photos)$/).click();
      const dl = await dlEv;
      const saved = await readFile((await dl.path())!);
      expect(saved.length).toBeGreaterThan(0);
      if (f.mimeType === "application/pdf") expect(saved).toEqual(f.buffer);
      expect([...blobs.values()].some((b) => b.equals(saved))).toBe(false);
      await msg.getByTestId("chat-bubble").click({ button: "right" });
      await h.msgAct(rx.page, /^Share$/).click();
      const exp = JSON.stringify({
        name: dl.suggestedFilename(),
        type:
          f.mimeType === "application/pdf" ? "application/pdf" : "image/jpeg",
        bytes: Array.from(saved),
      });
      await h.be(() => h.ss(rx.page, "e2e.shared-file"), exp);
      await h.snap(info, f.name, rx.page);
    }
  },
);
