import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { describe, expect, it } from "vitest";
import { act } from "react";
import { testTokenText } from "../../../test/cashuToken";
import { byTestId } from "../../../test/dom";
import { render } from "../../../test/render";
import { fakeWalletCommands } from "../../../test/walletCommands";
import { CashuTokenNewScreen } from "./CashuTokenNewScreen";

const TOKEN = testTokenText;

describe("CashuTokenNewScreen", () => {
  const renderPaste = async () => {
    const wallet = fakeWalletCommands();
    const registry = makeTestAppRegistry();
    registry.set(walletCommandsAtom, wallet.owner);
    const container = await render(<CashuTokenNewScreen />, registry);
    return { container, wallet };
  };
  const type = (container: HTMLElement, value: string) =>
    act(async () => {
      const field = byTestId<HTMLTextAreaElement>(
        container,
        "token-paste-input",
      );
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(field, value);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("receives a pasted token at once and keeps other text as a draft", async () => {
    const { container, wallet } = await renderPaste();
    await type(container, "not a token");
    expect(wallet.commands.saveCashuFromText).not.toHaveBeenCalled();
    await type(container, `here: ${TOKEN}`);
    expect(wallet.commands.saveCashuFromText).toHaveBeenCalledTimes(1);
    expect(wallet.commands.saveCashuFromText).toHaveBeenCalledWith(TOKEN, {
      navigateToTokens: true,
      onResolved: expect.any(Function),
    });
  });

  it("keeps the pasted token for a retry after a failure worth one", async () => {
    const { container, wallet } = await renderPaste();
    wallet.commands.saveCashuFromText.mockImplementation(
      async (_token, options) => options.onResolved?.("transient"),
    );
    await type(container, TOKEN);
    expect(
      byTestId<HTMLTextAreaElement>(container, "token-paste-input")?.value,
    ).toBe(TOKEN);
  });
});
