import * as LS from "@linky-fit/linkshu";
import { createId } from "@linky-fit/linksync";
import { en } from "@linky-fit/linky-core/i18n/en";
import { useAppDataTransfer } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import { Effect, Schema } from "effect";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { isCancelledShareError } from "../platform/fileExport";

const saveFile = vi.hoisted(() =>
  vi.fn<(f: { fileName: string }) => Promise<void>>(async () => undefined),
);
type Params = Parameters<typeof useAppDataTransfer>[0];
type Wallet = Pick<
  Params,
  "importCashuLegacyRows" | "importCashuOperation" | "importCashuProofs"
>;
const noWallet: Wallet = {
  importCashuLegacyRows: null,
  importCashuOperation: null,
  importCashuProofs: null,
};
const jsonFile = (body: object) =>
  Object.assign(new File([], "backup.txt"), {
    text: async () => JSON.stringify(body),
  });

const mount = async (
  wallet: Wallet = noWallet,
  stored: Partial<Pick<Params, "contacts" | "contactsRepository">> = {},
) => {
  const [insert, update, pushToast] = [vi.fn(), vi.fn(), vi.fn()];
  const fail = (fn: () => void, m: string) => () => {
    fn();
    throw new Error(m);
  };
  let transfer: ReturnType<typeof useAppDataTransfer> | undefined;
  const Harness = () => {
    const api = useAppDataTransfer({
      cashuOperations: [],
      loadCashuProofs: () => Promise.resolve([]),
      contacts: [],
      contactsRepository: {
        insert: fail(insert, "Unexpected contact insert"),
        update: fail(update, "Unexpected contact update"),
      },
      currentNpub: null,
      ...stored,
      ...wallet,
      pushToast,
      t: (k) => en[k],
      saveFile,
      isCancelledShareError,
    });
    useEffect(() => {
      transfer = api;
    }, [api]);
    return null;
  };
  await renderIntoDocument(<Harness />);
  if (!transfer) throw new Error("Transfer hook did not mount");
  return { transfer, insert, update, pushToast };
};

describe("useAppDataTransfer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    saveFile.mockReset();
    saveFile.mockResolvedValue(undefined);
  });

  it("rejects a backup containing wallet rows before writing contacts when the wallet is unavailable", async () => {
    const { transfer, insert, update, pushToast } = await mount();
    await act(() =>
      transfer.handleImportAppDataFilePicked(
        jsonFile({
          contacts: [{ name: "Alice" }],
          cashuTokens: [{ token: "cashuAbackup" }],
        }),
      ),
    );
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith(en.importWalletNotReady);
  });

  it("counts the operations of a backup that holds only a deferred receive", async () => {
    const importCashuOperation = vi.fn(async () =>
      LS.OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ"),
    );
    const boom = (m: string) => async () => {
      throw new Error(m);
    };
    const { transfer, pushToast } = await mount({
      importCashuLegacyRows: boom("Unexpected legacy rows"),
      importCashuOperation,
      importCashuProofs: boom("Unexpected proofs"),
    });
    const deferral = Schema.encodeSync(LS.NewOperation)(
      new LS.NewOperation({
        keysetId: null,
        feeReserve: null,
        inputsTotal: null,
        quoteId: null,
        invoice: null,
        sourceMint: null,
        counter: null,
        locked: null,
        expiresAt: null,
        error: null,
        kind: "deferredReceive",
        status: "pending",
        mint: LS.MintUrl.make("https://mint.example"),
        unit: LS.CurrencyUnit.make("sat"),
        amount: LS.Amount.make(21),
        createdAt: LS.UnixSeconds.make(1_700_000_000),
        tokenText: LS.TokenText.make("cashuBpending"),
      }),
    );
    await act(() =>
      transfer.handleImportAppDataFilePicked(
        jsonFile({ cashuOperations: [deferral] }),
      ),
    );
    expect(importCashuOperation).toHaveBeenCalledOnce();
    expect(pushToast).toHaveBeenCalledWith(
      "Import complete. Contacts added: 0, updated: 0, proofs: 0, wallet operations: 1.",
    );
  });

  it("matches imported contacts by npub and never by lightning address", async () => {
    const insert = vi.fn<Params["contactsRepository"]["insert"]>(
      () => Effect.void,
    );
    const update = vi.fn<Params["contactsRepository"]["update"]>(
      () => Effect.void,
    );
    const { transfer } = await mount(noWallet, {
      contacts: [
        {
          id: createId<"Contact">(),
          name: "Alice",
          npub: "npub1alice",
          lnAddress: "shared@linky.fit",
        },
        { id: createId<"Contact">(), name: "Bob", lnAddress: "bob@linky.fit" },
      ],
      contactsRepository: { insert, update },
    });
    const contacts = [
      { name: "Mallory", npub: "npub1mallory", lnAddress: "shared@linky.fit" },
      { name: "Bob", lnAddress: "BOB@linky.fit" },
      { name: "Bobby", lnAddress: "bob@linky.fit" },
    ];
    await act(() =>
      transfer.handleImportAppDataFilePicked(jsonFile({ contacts })),
    );
    expect(update).not.toHaveBeenCalled();
    expect(insert.mock.calls.map(([r]) => r.name)).toEqual([
      "Mallory",
      "Bobby",
    ]);
  });
});
