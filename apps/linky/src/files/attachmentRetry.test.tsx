import {
  ListingAmount,
  ListingCurrency,
  type SharedListing,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import * as appLog from "@linky-fit/linky-core/inspector/appLog";
import { decryptPrivateImageDataUri } from "@linky-fit/linky-core/lib/privateImageMessage";
import { act } from "react";
import { AppState } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { makeOnlineRegistry } from "../../test/networkReady";
import { render } from "../../test/render";
import { ListingImage, ListingThumbnail } from "../collaboration/ListingImage";
import { SharedListingCard } from "../collaboration/SharedListingCard";
import { PrivateFileBubble } from "./PrivateFileBubble";
import { PrivateImageBubble } from "./PrivateImageBubble";

vi.mock(
  "@linky-fit/linky-core/lib/privateImageMessage",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/lib/privateImageMessage")
    >()),
    decryptPrivateImageDataUri: vi.fn(),
  }),
);
vi.mock("@linky-fit/linky-core/react/collaboration/useListingMarks", () => ({
  useHiddenListingKeys: () => new Set(),
  useSetListingHidden: () => vi.fn(),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useNpubMessageContactInfo: () => () => null,
}));
vi.mock("@linky-fit/linky-core/react/collaboration/useCollaboration", () => ({
  useListingPriceText: () => () => "10 sat",
}));
vi.mock("./PdfRenderer", () => ({ PdfRenderer: () => null }));

const decrypt = vi.mocked(decryptPrivateImageDataUri);
const URI = "data:image/jpeg;base64,AA";
const photo = {
  type: "linky.private_image.v1",
  url: "https://blossom.example/photo",
  encryptedSha256: "0".repeat(64),
  encryptedSize: 100,
  fileType: "image/jpeg",
  key: "1".repeat(64),
  nonce: "2".repeat(24),
  originalSha256: "3".repeat(64),
  storageEncoding: "raw",
  encryptionAlgorithm: "aes-gcm",
  height: 10,
  width: 400,
} as const;
const listing: SharedListing["listing"] = {
  id: "eggs",
  side: "offer",
  title: "Eggs",
  amount: ListingAmount.make("90"),
  currency: ListingCurrency.make("SAT"),
  unit: "per 10",

  description: "",
  image: photo,
};
const shared = { author: makeIdentity().pubkey, listing };

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const shownPhoto = (container: HTMLElement) =>
  container.querySelector(`img[src="${URI}"]`);

beforeEach(() => {
  vi.useFakeTimers();
  decrypt.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an attachment that did not load", () => {
  it.each([
    [
      "photo message",
      <PrivateImageBubble payload={photo} rumorId={null} shown />,
    ],
    ["listing photo", <ListingImage source={photo} label="Eggs" />],
  ])("loads a %s again on Try again", async (_name, element) => {
    const screen = await render(element);
    await pass(0);
    expect(decrypt).toHaveBeenCalledTimes(1);
    decrypt.mockResolvedValue(URI);
    await press(buttonNamed(screen, "Try again"));
    await pass(0);
    expect(decrypt).toHaveBeenCalledTimes(2);
    expect(shownPhoto(screen)).not.toBeNull();
    expect(buttonNamed(screen, "Try again")).toBeNull();
  });

  it("loads a PDF again on Try again", async () => {
    const screen = await render(
      <PrivateFileBubble
        payload={{
          ...photo,
          fileType: "application/pdf",
          fileName: "bill.pdf",
        }}
        rumorId={null}
        shown
      />,
    );
    await pass(0);
    decrypt.mockResolvedValue("data:application/pdf;base64,AA");
    await press(buttonNamed(screen, "Try again"));
    await pass(0);
    expect(screen.textContent).toContain("bill.pdf");
    expect(buttonNamed(screen, "Try again")).toBeNull();
  });

  it("opens no listing when Try again is pressed on a shared listing", async () => {
    const onOpen = vi.fn();
    const screen = await render(
      <SharedListingCard shared={shared} onOpen={onOpen} />,
    );
    await pass(0);
    await press(buttonNamed(screen, "Try again"));
    await pass(0);
    expect(decrypt).toHaveBeenCalledTimes(2);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([
    [
      "photo message",
      <PrivateImageBubble payload={photo} rumorId={null} shown />,
    ],
    ["listing thumbnail", <ListingThumbnail source={photo} label="Eggs" />],
  ])("tries a %s once per reconnect", async (_name, element) => {
    const { registry, setOnline } = makeOnlineRegistry();
    setOnline(false);
    await render(element, registry);
    await pass(30_000);
    expect(decrypt).toHaveBeenCalledTimes(1);
    setOnline(true);
    await pass(60_000);
    expect(decrypt).toHaveBeenCalledTimes(2);
    setOnline(false);
    await pass(5_000);
    setOnline(true);
    await pass(60_000);
    expect(decrypt).toHaveBeenCalledTimes(3);
  });

  it("reports why without the message of a foreign error, which may quote the URL", async () => {
    const report = vi.spyOn(appLog, "reportAppLog");
    decrypt
      .mockReset()
      .mockRejectedValueOnce(
        new TypeError("Invalid URL https://user:hunter2@blossom.example"),
      )
      .mockRejectedValueOnce(new Error("chat-image-download-failed"));
    const screen = await render(<ListingImage source={photo} label="Eggs" />);
    await pass(0);
    await press(buttonNamed(screen, "Try again"));
    await pass(0);
    expect(report.mock.calls.map(([row]) => row.payload)).toEqual([
      { attempt: 1, fileType: "image/jpeg", reason: "TypeError" },
      {
        attempt: 2,
        fileType: "image/jpeg",
        reason: "chat-image-download-failed",
      },
    ]);
    report.mockRestore();
  });

  it("does not try again by itself while the device stays online, also after a return to the foreground", async () => {
    let onChange: (state: "active" | "background") => void = () => {};
    const subscribe = vi
      .spyOn(AppState, "addEventListener")
      .mockImplementation((_type, listener) => {
        onChange = listener;
        return { remove: () => {} };
      });
    const state = vi.spyOn(AppState, "currentState", "get");
    state.mockReturnValue("active");
    await render(<PrivateImageBubble payload={photo} rumorId={null} shown />);
    await pass(10_000);
    for (const next of ["background", "active"] as const) {
      state.mockReturnValue(next);
      await act(async () => onChange(next));
      await pass(10_000);
    }
    expect(decrypt).toHaveBeenCalledTimes(1);
    subscribe.mockRestore();
    state.mockRestore();
  });
});
