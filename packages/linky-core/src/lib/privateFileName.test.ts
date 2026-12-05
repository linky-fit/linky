import { describe, expect, it } from "vitest";
import {
  privateFileExportName,
  sanitizeExportFileName,
} from "./privateFileName";

describe("sanitizeExportFileName", () => {
  it("forces the real extension and strips paths and control characters", () => {
    expect(sanitizeExportFileName("invoice.html", "pdf")).toBe("invoice.pdf");
    expect(sanitizeExportFileName("Invoice 2026.PDF", "pdf")).toBe(
      "Invoice 2026.pdf",
    );
    expect(sanitizeExportFileName("C:\\dir\\a<b>.pdf", "pdf")).toBe("ab.pdf");
    expect(sanitizeExportFileName("..\u0000", "pdf")).toBeNull();
    expect(sanitizeExportFileName(`${"x".repeat(200)}.pdf`, "pdf")).toBe(
      `${"x".repeat(116)}.pdf`,
    );
  });
});

describe("privateFileExportName", () => {
  it("names a file without a safe name of its own after its type", () => {
    expect(privateFileExportName("image/jpeg")).toBe("linky-image.jpg");
    expect(privateFileExportName("application/pdf", "..")).toBe(
      "linky-document.pdf",
    );
    expect(privateFileExportName("application/pdf", "Faktura.pdf")).toBe(
      "Faktura.pdf",
    );
  });
});
