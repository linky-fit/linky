import {
  Amount,
  CurrencyUnit,
  MintUrl,
  NewOperation,
  OperationId,
  TokenText,
  UnixSeconds,
} from "@linky-fit/linkshu";
import { createId, makeContactsRepository } from "@linky-fit/linksync";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect, Schema } from "effect";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { en } from "@linky-fit/linky-core/i18n/en";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { useAppDataTransfer } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import { isCancelledShareError } from "../platform/fileExport";

const mocks = vi.hoisted(() => ({
  saveFile: vi.fn<(file: { fileName: string }) => Promise<void>>(
    async () => undefined,
  ),
}));

type WalletImports = Pick<
  Parameters<typeof useAppDataTransfer>[0],
  "importCashuLegacyRows" | "importCashuOperation" | "importCashuProofs"
>;

const walletUnavailable: WalletImports = {
  importCashuLegacyRows: null,
  importCashuOperation: null,
  importCashuProofs: null,
};

type HookParams = Parameters<typeof useAppDataTransfer>[0];

const mount = async (
  wallet: WalletImports = walletUnavailable,
  stored: Partial<
    Pick<HookParams, "contacts" | "contactsRepository">
  > | null = null,
) => {
  const insertAllIfAbsent = vi.fn();
  const update = vi.fn();
  const pushToast = vi.fn();
  let transfer: ReturnType<typeof useAppDataTransfer> | undefined;
  const Harness = () => {
    const api = useAppDataTransfer({
      cashuOperations: [],
      loadCashuProofs: () => Promise.resolve([]),
      contacts: [],
      contactsRepository: {
        insertAllIfAbsent: () => {
          insertAllIfAbsent();
          throw new Error("Unexpected contact insert");
        },
        update: () => {
          update();
          throw new Error("Unexpected contact update");
        },
      },
      currentNpub: null,
      ...stored,
      ...wallet,
      pushToast,
      t: (key) => en[key],
      saveFile: mocks.saveFile,
      isCancelledShareError,
    });
    useEffect(() => {
      transfer = api;
    }, [api]);
    return null;
  };
  await renderIntoDocument(<Harness />);
  if (!transfer) throw new Error("Transfer hook did not mount");
  return { transfer, insertAllIfAbsent, update, pushToast };
};

describe("useAppDataTransfer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mocks.saveFile.mockReset();
    mocks.saveFile.mockResolvedValue(undefined);
  });

  it("rejects a backup containing wallet rows before writing contacts when the wallet is unavailable", async () => {
    const { transfer, insertAllIfAbsent, update, pushToast } = await mount();
    const file = Object.assign(new File([], "backup.txt"), {
      text: async () =>
        JSON.stringify({
          contacts: [{ name: "Alice" }],
          cashuTokens: [{ token: "cashuAbackup" }],
        }),
    });
    await act(() => transfer.handleImportAppDataFilePicked(file));
    expect(insertAllIfAbsent).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith(en.importWalletNotReady);
  });

  it("imports a backup that holds only a deferred receive", async () => {
    const importCashuOperation = vi.fn(async () =>
      OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ"),
    );
    const { transfer } = await mount({
      importCashuLegacyRows: async () => {
        throw new Error("Unexpected legacy rows");
      },
      importCashuOperation,
      importCashuProofs: async () => {
        throw new Error("Unexpected proofs");
      },
    });
    const deferral = Schema.encodeSync(NewOperation)(
      new NewOperation({
        kind: "deferredReceive",
        status: "pending",
        mint: MintUrl.make("https://mint.example"),
        unit: CurrencyUnit.make("sat"),
        keysetId: null,
        amount: Amount.make(21),
        feeReserve: null,
        inputsTotal: null,
        quoteId: null,
        invoice: null,
        sourceMint: null,
        counter: null,
        locked: null,
        expiresAt: null,
        createdAt: UnixSeconds.make(1_700_000_000),
        tokenText: TokenText.make("cashuBpending"),
        error: null,
      }),
    );
    const file = Object.assign(new File([], "backup.txt"), {
      text: async () => JSON.stringify({ cashuOperations: [deferral] }),
    });

    await act(() => transfer.handleImportAppDataFilePicked(file));

    expect(importCashuOperation).toHaveBeenCalledOnce();
  });

  const contactsStore = () =>
    makeContactsRepository(makeTestLinkyStore().store);

  const contactsFile = (
    contacts: ReadonlyArray<
      { name: string; npub?: string; lnAddress?: string } | string
    >,
  ) => ({
    text: async () => JSON.stringify({ contacts }),
  });

  it("matches imported contacts by npub and never by lightning address", async () => {
    const contactsRepository = contactsStore();
    for (const contact of [
      { name: "Alice", npub: "npub1alice", lnAddress: "shared@linky.fit" },
      { name: "Bob", lnAddress: "bob@linky.fit" },
    ])
      Effect.runSync(
        contactsRepository.insert({ id: createId<"Contact">(), ...contact }),
      );
    const { transfer } = await mount(walletUnavailable, {
      contacts: Effect.runSync(contactsRepository.all),
      contactsRepository,
    });

    await act(() =>
      transfer.handleImportAppDataFilePicked(
        contactsFile([
          {
            name: "Mallory",
            npub: "npub1mallory",
            lnAddress: "shared@linky.fit",
          },
          { name: "Mallory again", npub: "npub1mallory" },
          { name: "Bob", lnAddress: "BOB@linky.fit" },
          { name: "Bobby", lnAddress: "bob@linky.fit" },
          "broken",
        ]),
      ),
    );

    expect(
      Effect.runSync(contactsRepository.all).map(({ name }) => name),
    ).toEqual(["Alice", "Bob", "Mallory", "Bobby"]);
  });

  it("stores and counts every contact but the one the store refuses", async () => {
    const stored = contactsStore();
    const { transfer, pushToast } = await mount(walletUnavailable, {
      contactsRepository: {
        ...stored,
        insertAllIfAbsent: (rows) =>
          rows.some(({ name }) => name === "Contact 60")
            ? Effect.die(new Error("refused"))
            : stored.insertAllIfAbsent(rows),
      },
    });
    const names = Array.from({ length: 120 }, (_, i) => `Contact ${i}`);

    await act(() =>
      transfer.handleImportAppDataFilePicked(
        contactsFile([
          ...names.map((name) => ({
            name,
            ...(name === "Contact 60" ? { npub: "npub1retry" } : {}),
          })),
          { name: "Retry", npub: "npub1retry" },
        ]),
      ),
    );

    expect(Effect.runSync(stored.all).map(({ name }) => name)).toEqual([
      ...names.filter((name) => name !== "Contact 60"),
      "Retry",
    ]);
    expect(pushToast).toHaveBeenCalledWith(expect.stringContaining("120"));
  });
});
