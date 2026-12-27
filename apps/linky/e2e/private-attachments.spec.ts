import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { setBaseStorage, MOBILE_VIEWPORT } from "./helpers/appState";
import { addContactByNpub } from "./helpers/contacts";
import { watchAppErrors } from "./helpers/diagnostics";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import {
  stubFiatRates,
  stubThirdPartyAssets,
  stubBlossom,
  testPng,
} from "./helpers/network";

/** Picks the action of the message's actions, which the app lists as rows of its sheet. */
const messageAction = (page: Page, name: RegExp | string): Locator =>
  page
    .locator('[data-testid="message-action"]:visible')
    .filter({ hasText: name });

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

test("private images and PDFs reach a peer, decrypt and save, with seen receipts", async ({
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
    });
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    await stubBlossom(page, blobs);
    await page.goto("/#wallet");
    await expect(page.getByLabel("Available balance")).toBeVisible();
    accounts.push({ context, page, identity, errors });
  }
  const [sender, receiver] = accounts;
  try {
    await addContactByNpub(sender.page, receiver.identity.npub);
    await addContactByNpub(receiver.page, sender.identity.npub);
    const png = await testPng(sender.page);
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
        name: "smoke.pdf",
        mimeType: "application/pdf",
        buffer: makePdf(),
        selector: '[aria-label="Open PDF"] img',
      },
    ];
    for (const file of files) {
      await test.step(`send, decrypt and save ${file.name}`, async () => {
        const previousMessageIds = await receiver.page
          .locator('[data-testid="chat-message"][data-direction="in"]')
          .evaluateAll((messages) =>
            messages.map((message) => message.getAttribute("data-message-id")),
          );
        const previousMessageCount = previousMessageIds.length;
        const newMessages = receiver.page.locator(
          `[data-testid="chat-message"][data-direction="in"]${previousMessageIds.map((id) => `:not([data-message-id="${id}"])`).join("")}`,
        );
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
        // Staging never sends; the composer's send button ships every staged
        // attachment in order.
        const stagedCount = file.companion ? 2 : 1;
        await expect(
          sender.page.getByRole("button", { name: /^Remove attachment: / }),
        ).toHaveCount(stagedCount);
        await sender.page.locator('[data-testid="chat-send"]:visible').click();
        await expect(
          receiver.page.locator(
            '[data-testid="chat-message"][data-direction="in"]',
          ),
        ).toHaveCount(previousMessageCount + stagedCount);
        await expect(
          sender.page.getByRole("group", { name: "Attachments" }),
        ).toHaveCount(0);
        const attachments = newMessages.filter({
          has: receiver.page.locator(file.selector),
        });
        await expect(attachments).toHaveCount(stagedCount);
        if (file.companion)
          await expect(attachments.nth(1).locator(file.selector)).toBeVisible();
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
      });
    }
    await test.step("reopen the conversation without the attachment host", async () => {
      await receiver.page.route("https://blossom.primal.net/**", (route) =>
        route.abort(),
      );
      await receiver.page.reload();
      await expect(receiver.page.locator(files[0]!.selector)).toHaveCount(2);
      await expect(receiver.page.locator(files[1]!.selector)).toBeVisible();
    });
    for (const account of accounts) account.errors.assertClean();
  } finally {
    for (const account of accounts) await account.context.close();
  }
});
