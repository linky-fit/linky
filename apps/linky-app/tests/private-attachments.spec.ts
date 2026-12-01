import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { setBaseStorage, MOBILE_VIEWPORT } from "./helpers/appState";
import { addContactByNpub } from "./helpers/contacts";
import { watchAppErrors } from "./helpers/diagnostics";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { onExpoBuild } from "./helpers/routes";

/** The chat's message field: the Vite app's editor, or the Expo app's text area. */
const messageEditor = (page: Page): Locator =>
  onExpoBuild()
    ? page.locator('[data-testid="chat-input"]:visible')
    : page.getByRole("textbox");

/** What the message field holds, as each app's field reports it. */
const expectEditorText = (editor: Locator, text: string) =>
  onExpoBuild()
    ? expect(editor).toHaveValue(text)
    : expect(editor).toHaveText(text);

/** Picks the action of the message's actions, which the Expo app lists as rows of its sheet. */
const messageAction = (page: Page, name: RegExp | string): Locator =>
  onExpoBuild()
    ? page
        .locator('[data-testid="message-action"]:visible')
        .filter({ hasText: name })
    : page
        .getByRole("dialog", { name: "Message actions" })
        .getByRole("button", { name, exact: true });

const makePdf = (): Buffer => {
  const stream = "BT /F1 24 Tf 40 100 Td (Private attachment smoke) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(document);
  document += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1))
    document += `${String(offset).padStart(10, "0")} 00000 n \n`;
  document += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(document);
};

test("private images and PDFs reach a peer, decrypt, save and share with seen receipts", async ({
  browser,
}, testInfo) => {
  const blobs = new Map<string, Buffer>();
  const accounts = [];
  for (const label of ["attachment sender", "attachment receiver"]) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      serviceWorkers: "block",
      viewport: MOBILE_VIEWPORT,
    });
    const page = await context.newPage();
    const errors = watchAppErrors(page, label);
    const identity = await createSeedIdentity();
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await page.addInitScript(() => {
      localStorage.setItem("linky.seen_receipts_enabled_at_sec.v1", "1");
      Object.defineProperty(navigator, "canShare", { value: () => true });
      Object.defineProperty(navigator, "share", {
        value: async (data: ShareData) => {
          const file = data.files?.[0];
          if (!file) throw new Error("Expected a shared file");
          sessionStorage.setItem(
            "e2e.shared-file",
            JSON.stringify({
              name: file.name,
              type: file.type,
              bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
            }),
          );
        },
      });
    });
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    // Store the actual encrypted upload and return it to either browser.
    await page.route("https://blossom.primal.net/**", async (route) => {
      const request = route.request();
      const headers = { "Access-Control-Allow-Origin": "*" };
      if (request.method() === "PUT") {
        const body = request.postDataBuffer();
        if (!body) throw new Error("Empty attachment upload");
        const sha256 = createHash("sha256").update(body).digest("hex");
        const url = `https://blossom.primal.net/${sha256}`;
        blobs.set(url, body);
        await route.fulfill({ headers, json: { url, sha256 } });
        return;
      }
      const body = blobs.get(request.url());
      if (!body) return route.fallback();
      await route.fulfill({ headers, body, contentType: "text/plain" });
    });
    await page.goto("/#wallet");
    await expect(page.getByLabel("Available balance")).toBeVisible();
    accounts.push({ context, page, identity, errors });
  }
  const [sender, receiver] = accounts;
  try {
    await addContactByNpub(sender.page, receiver.identity.npub);
    await addContactByNpub(receiver.page, sender.identity.npub);
    const png = await sender.page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas context");
      context.fillStyle = "#3498db";
      context.fillRect(0, 0, 64, 64);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const files = [
      {
        name: "smoke.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
        selector: '[aria-label="Open image"] img',
        // Picked together with smoke.png to cover staging several files.
        companion: {
          name: "companion.png",
          mimeType: "image/png",
          buffer: Buffer.from(png, "base64"),
        },
      },
      {
        name: "keyboard-paste.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
        selector: '[aria-label="Open image"] img',
      },
      {
        name: "system-paste.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
        selector: '[aria-label="Open image"] img',
      },
      {
        name: "smoke.pdf",
        mimeType: "application/pdf",
        buffer: makePdf(),
        selector: '[aria-label="Open PDF"] img',
      },
    ];
    for (const file of files) {
      await test.step(`send, decrypt and export ${file.name}`, async () => {
        const editor = messageEditor(sender.page);
        const previousMessageIds = await receiver.page
          .locator('[data-testid="chat-message"][data-direction="in"]')
          .evaluateAll((messages) =>
            messages.map((message) => message.getAttribute("data-message-id")),
          );
        const previousMessageCount = previousMessageIds.length;
        const newMessages = receiver.page.locator(
          `[data-testid="chat-message"][data-direction="in"]${previousMessageIds.map((id) => `:not([data-message-id="${id}"])`).join("")}`,
        );
        if (file.name === "keyboard-paste.png") {
          await sender.page.bringToFront();
          await editor.fill("Keep this draft");
          await sender.context.grantPermissions([
            "clipboard-read",
            "clipboard-write",
          ]);
          await sender.page.evaluate(async (bytes) => {
            // Restore the browser clipboard hidden by setBaseStorage's stub.
            Reflect.deleteProperty(navigator, "clipboard");
            await navigator.clipboard.write([
              new ClipboardItem({
                "image/png": new Blob([new Uint8Array(bytes)], {
                  type: "image/png",
                }),
              }),
            ]);
          }, Array.from(file.buffer));
          await editor.press("ControlOrMeta+V");
        } else if (file.name === "system-paste.png") {
          // Exercise the paste event without a keydown, as system Paste does.
          await editor.evaluate((element, bytes) => {
            const clipboardData = new DataTransfer();
            clipboardData.items.add(
              new File([new Uint8Array(bytes)], "image.png", {
                type: "image/png",
              }),
            );
            clipboardData.setData("text/plain", "Image source URL");
            element.dispatchEvent(
              new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData,
              }),
            );
          }, Array.from(file.buffer));
        } else {
          const fileChooser = sender.page.waitForEvent("filechooser");
          await sender.page
            .getByRole("button", { name: "Add image or PDF", exact: true })
            .click();
          await (
            await fileChooser
          ).setFiles([
            { name: file.name, mimeType: file.mimeType, buffer: file.buffer },
            ...(file.companion ? [file.companion] : []),
          ]);
        }
        // Staging never sends; the composer's send button ships every staged
        // attachment in order and any typed text as the final message.
        const stagedCount = file.companion ? 2 : 1;
        await expect(
          sender.page.getByRole("button", { name: /^Remove attachment: / }),
        ).toHaveCount(stagedCount);
        await expectEditorText(
          editor,
          file.name === "keyboard-paste.png" ? "Keep this draft" : "",
        );
        const followUpTextCount = file.name === "keyboard-paste.png" ? 1 : 0;
        await sender.page
          .locator(
            onExpoBuild()
              ? '[data-testid="chat-send"]:visible'
              : '[data-guide="chat-send"]',
          )
          .click();
        await expect(
          receiver.page.locator(
            '[data-testid="chat-message"][data-direction="in"]',
          ),
        ).toHaveCount(previousMessageCount + stagedCount + followUpTextCount);
        await expect(
          sender.page.getByRole("group", { name: "Attachments" }),
        ).toHaveCount(0);
        await expectEditorText(editor, "");
        const attachments = newMessages.filter({
          has: receiver.page.locator(file.selector),
        });
        await expect(attachments).toHaveCount(stagedCount);
        if (file.companion)
          await expect(attachments.nth(1).locator(file.selector)).toBeVisible();
        if (followUpTextCount)
          await expect(
            newMessages.filter({ hasText: "Keep this draft" }),
          ).toHaveCount(1);
        const message = attachments.first();
        await expect(message.locator(file.selector)).toBeVisible();
        await expect
          .poll(() =>
            message
              .locator(file.selector)
              .evaluate(
                (element) =>
                  element instanceof HTMLImageElement &&
                  element.complete &&
                  element.naturalWidth > 0,
              ),
          )
          .toBe(true);
        await expect(
          sender.page
            .locator('[data-testid="chat-message"][data-direction="out"]')
            .last(),
        ).toHaveAttribute("data-seen", "true");
        if (file.mimeType !== "application/pdf") {
          await test.step("full-screen viewer covers the chat chrome", async () => {
            await message.getByRole("button", { name: "Open image" }).click();
            const viewer = receiver.page.getByTestId("attachment-viewer");
            await expect(viewer).toBeVisible();
            // Portaled out of the app root, so no chat ancestor's stacking
            // context can paint the topbar or the compose bar over it.
            expect(
              await viewer.evaluate(
                (element) =>
                  !document.getElementById("root")?.contains(element),
              ),
            ).toBe(true);
            const covered = await receiver.page.evaluate(() => {
              const viewer = document.querySelector(
                '[data-testid="attachment-viewer"]',
              );
              const probes = [
                document.querySelector('[role="banner"]'),
                document.querySelector('[data-testid="chat-compose"]'),
              ];
              return probes.every((probe) => {
                if (!probe) return true;
                const rect = probe.getBoundingClientRect();
                const hit = document.elementFromPoint(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                );
                return Boolean(hit && viewer?.contains(hit));
              });
            });
            expect(covered).toBe(true);
            await viewer.getByRole("button", { name: "Back to chat" }).click();
            await expect(viewer).toHaveCount(0);
          });
        }
        await message.getByTestId("chat-bubble").click({ button: "right" });
        const downloadEvent = receiver.page.waitForEvent("download");
        await messageAction(receiver.page, /^(Save|Save to photos)$/).click();
        const download = await downloadEvent;
        const path = await download.path();
        if (!path) throw new Error("Missing downloaded file");
        const saved = await readFile(path);
        expect(saved.length).toBeGreaterThan(0);
        if (file.mimeType === "application/pdf")
          expect(saved).toEqual(file.buffer);
        expect([...blobs.values()].some((blob) => blob.equals(saved))).toBe(
          false,
        );
        await message.getByTestId("chat-bubble").click({ button: "right" });
        await messageAction(
          receiver.page,
          onExpoBuild() ? /^Share$/ : "Share",
        ).click();
        await expect
          .poll(() =>
            receiver.page.evaluate(() =>
              sessionStorage.getItem("e2e.shared-file"),
            ),
          )
          .toBe(
            JSON.stringify({
              name: download.suggestedFilename(),
              type:
                file.mimeType === "application/pdf"
                  ? "application/pdf"
                  : "image/jpeg",
              bytes: Array.from(saved),
            }),
          );
        await testInfo.attach(file.name, {
          body: await receiver.page.screenshot(),
          contentType: "image/png",
        });
      });
    }
    for (const account of accounts) account.errors.assertClean();
  } finally {
    for (const account of accounts) await account.context.close();
  }
});
