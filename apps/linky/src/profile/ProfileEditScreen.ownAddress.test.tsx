import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
  ProfileFetchResult,
  ProfileMetadata,
  ProfileUpdated,
  UnixSeconds,
} from "@linky-fit/linkstr";
import type { LifecyclePort } from "@linky-fit/linky-core/platform/ports";
import { useOwnLightningAddressClaimDriver } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import {
  claimedOwnLightningAddressAtom,
  ownedLightningAddressesAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import {
  pendingOwnAddressClaimAtom,
  readPendingOwnAddressClaim,
  writePendingOwnAddressClaim,
} from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  makeTestAppRegistry,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import {
  invoiceTimestamp,
  makeLightningInvoice,
} from "@linky-fit/linky-core/testing/lightningInvoice";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { Exit } from "effect";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render, unmountAll } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";

const relays = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  publishProfile: vi.fn(),
  publishStatus: vi.fn(),
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => relays,
}));
vi.mock(
  "@linky-fit/linky-core/react/profile/useProxyPaymentCurrencies",
  () => ({ useOwnProxyPaymentCurrencies: () => [] }),
);
const wallet = vi.hoisted(() => ({
  balance: 5000,
  busy: false,
  melts: new Array<{ status: string }>(),
  /** The invoice the inventory's melts paid, as the live read model shows them. */
  invoice: "",
  inventoryLoaded: true,
  /** Whether the wallet's commands answer, as an open wallet's do. */
  commandsOpen: true,
}));
vi.mock(
  "@linky-fit/linky-core/state/linkshu/commands",
  async (importOriginal) => {
    const { Atom, AsyncResult } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/linkshu/commands")
      >()),
      linkshuCommandsAtom: Atom.make(() =>
        AsyncResult.success({
          readCashuMeltOperations: async () => {
            if (!wallet.commandsOpen) throw new Error("wallet closed");
            return wallet.melts;
          },
        }),
      ),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
    >()),
    useWalletBalance: () => ({
      cashuBalance: wallet.balance,
      cashuBalanceAfterMelt: wallet.balance,
      cashuIsBusy: wallet.busy,
    }),
    useWalletInventory: () => ({
      unspentProofs: [],
      balances: [],
      deferredReceives: [],
      loaded: wallet.inventoryLoaded,
      operations: wallet.melts.map(({ status }) => ({
        kind: "melt",
        invoice: wallet.invoice,
        status,
      })),
      proofs: [],
      transfers: [],
    }),
  }),
);

import { makeTabLock } from "../platform/walletWork";
import { ProfileEditScreen } from "./ProfileEditScreen";

const SERVER = "https://npub.linky.fit";
const CLAIM_URL = `${SERVER}/api/v1/info/username`;
const INFO_URL = `${SERVER}/api/v1/info`;
const secretKey = NostrSecretKey.make(createSecretKey(7));
const npub = encodeNpub(derivePubkey(secretKey));

type Finalize = () => Response;
const finalizeOk: Finalize = () =>
  new Response(JSON.stringify({ error: false }), { status: 200 });

/** npub.cash: a check answers with `preview`, a claim with `finalize`, and its info with the identity's `username`. */
const stubServer = (
  preview: () => Response,
  finalize = finalizeOk,
  info: () => Response = () => Response.json({ username: null }),
) => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === INFO_URL) return info();
    expect(url).toBe(CLAIM_URL);
    return String(init?.body).includes("paymentToken") ? finalize() : preview();
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};

const invoiceUnpaid: Finalize = () =>
  new Response(JSON.stringify({ error: true, message: "Invoice unpaid..." }), {
    status: 402,
  });

const forSale = (invoice: string) => () =>
  new Response(
    JSON.stringify({
      message: "Payment required",
      data: { paymentRequest: invoice, paymentToken: "original-token" },
    }),
    { status: 402 },
  );

const claimsOf = (fetcher: ReturnType<typeof stubServer>) =>
  fetcher.mock.calls.filter(([, init]) =>
    String(init?.body).includes("paymentToken"),
  );

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const mount = async (lifecycle: Partial<LifecyclePort> = {}) => {
  const ports = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...ports,
      lifecycle: {
        ...ports.lifecycle,
        withTabLockIfFree: makeTabLock(),
        ...lifecycle,
      },
    },
    session: signedInSession({ nsec: encodeNsec(secretKey) }),
  });
  registry.set(ownedLightningAddressesAtom, { addresses: [], loading: false });
  const commands = fakeWalletCommands();
  registry.set(walletCommandsAtom, commands.owner);
  const container = await render(
    <>
      <ProfileEditScreen />
      <ClaimDriver />
    </>,
    registry,
  );
  await advance(0);
  return { commands, container, registry };
};

/** The shell's driver, which completes a paid claim. */
function ClaimDriver() {
  useOwnLightningAddressClaimDriver(true);
  return null;
}

const field = (container: HTMLElement) =>
  byTestId<HTMLInputElement>(container, "profile-edit-ln-address");
const purchaseButton = (container: HTMLElement) =>
  byTestId(container, "profile-own-ln-address-purchase");
const claimedDialog = () =>
  byTestId(document.body, "profile-own-ln-address-claimed");

/** Starts own-address mode, types `username` and lets the availability check run. */
const offer = async (container: HTMLElement, username = "alice") => {
  await press(byTestId(container, "profile-own-ln-address"));
  await typeInto(field(container), username);
  await advance(1_000);
};

/** Taps the purchase and lets the payment, the claim and the profile save finish. */
const buy = async (
  container: HTMLElement,
  commands: ReturnType<typeof fakeWalletCommands>,
) => {
  await press(purchaseButton(container));
  await act(async () => commands.settle());
  // The driver found the purchase holding the claim lock and comes back a second later.
  await advance(1_000);
};

beforeEach(() => {
  vi.useFakeTimers({ now: invoiceTimestamp * 1000 });
  wallet.balance = 5000;
  wallet.busy = false;
  wallet.melts = [{ status: "paid" }];
  wallet.invoice = "";
  wallet.inventoryLoaded = true;
  wallet.commandsOpen = true;
  relays.fetchProfile.mockResolvedValue(
    Exit.succeed(
      new ProfileFetchResult({
        profile: new ProfileUpdated({
          pubkey: derivePubkey(secretKey),
          metadata: new ProfileMetadata({
            name: "Alice",
            lud16: `${npub}@linky.fit`,
          }),
          updatedAt: UnixSeconds.make(100),
        }),
        status: null,
      }),
    ),
  );
  relays.publishProfile.mockResolvedValue(Exit.succeed(undefined));
  relays.publishStatus.mockResolvedValue(Exit.succeed(undefined));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("getting an own lightning address", () => {
  it("clears the npub address, shows the linky.fit suffix and hides saving until a username is bought", async () => {
    const { container } = await mount();
    await typeInto(byTestId(container, "profile-edit-name"), "Alice B");
    expect(byTestId(container, "profile-save")).not.toBeNull();
    expect(byTestId(container, "profile-own-ln-address-suffix")).toBeNull();

    await press(byTestId(container, "profile-own-ln-address"));
    expect(field(container)?.value).toBe("");
    expect(
      byTestId(container, "profile-own-ln-address-suffix")?.textContent,
    ).toBe("@linky.fit");
    expect(byTestId(container, "profile-own-ln-address")).toBeNull();
    expect(purchaseButton(container)?.textContent).toBe("Purchase");
    expect(purchaseButton(container)?.getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(byTestId(container, "profile-save")).toBeNull();
  });

  it("leaves own-address mode when a domain is typed", async () => {
    const { container } = await mount();
    await press(byTestId(container, "profile-own-ln-address"));
    await typeInto(field(container), "bob@example.com");
    expect(byTestId(container, "profile-own-ln-address-suffix")).toBeNull();
    expect(field(container)?.value).toBe("bob@example.com");
  });
});

describe("buying an own lightning address", () => {
  it("checks the username a second after typing, pays the shown invoice, claims it with its payment token, saves the profile and congratulates", async () => {
    const invoice = makeLightningInvoice();
    const fetcher = stubServer(forSale(invoice));
    const { commands, container, registry } = await mount();
    await press(byTestId(container, "profile-own-ln-address"));
    await typeInto(field(container), "alice");
    await advance(900);
    expect(fetcher).not.toHaveBeenCalled();
    await advance(100);
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ username: "alice" }),
    );
    expect(purchaseButton(container)?.textContent).toContain("2,000 sat");

    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).toHaveBeenCalledExactlyOnceWith(invoice);
    expect(claimsOf(fetcher).map(([, init]) => init?.body)).toEqual([
      JSON.stringify({ paymentToken: "original-token", username: "alice" }),
    ]);
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({ lud16: "alice@linky.fit" }),
    );
    expect(claimedDialog()?.textContent).toContain("alice@linky.fit");
    expect(registry.get(claimedOwnLightningAddressAtom)).toBe(
      "alice@linky.fit",
    );
  });

  it("pays once however often the button is tapped while the purchase runs", async () => {
    stubServer(forSale(makeLightningInvoice()));
    const { commands, container } = await mount();
    await offer(container);
    await act(async () => {
      purchaseButton(container)?.click();
      purchaseButton(container)?.click();
    });
    await press(purchaseButton(container));
    await act(async () => commands.settle());
    await advance(0);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).toHaveBeenCalledOnce();
  });

  it("pays nothing while another tab runs a purchase", async () => {
    stubServer(forSale(makeLightningInvoice()));
    const { commands, container } = await mount({
      withTabLockIfFree: async () => undefined,
    });
    await offer(container);
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
  });

  it("pays nothing when the username changed while the purchase waited for the lock", async () => {
    stubServer(forSale(makeLightningInvoice()));
    let release: () => void = () => {};
    const lockFree = new Promise<void>((resolve) => (release = resolve));
    const { commands, container } = await mount({
      withTabLockIfFree: async ({ fn }) => {
        await lockFree;
        return fn();
      },
    });
    await offer(container);
    await press(purchaseButton(container));
    await typeInto(field(container), "bob");
    await act(async () => release());
    await advance(0);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
  });

  it("holds the wallet-work guard from before the payment until the wallet answers", async () => {
    stubServer(forSale(makeLightningInvoice()));
    const events: string[] = [];
    const { commands, container } = await mount({
      acquireWalletWorkGuard: async () => {
        events.push("guard");
        return () => events.push("release");
      },
    });
    commands.commands.payLightningInvoiceWithCashu.mockImplementation(
      async () => {
        events.push("pay");
        return "paid";
      },
    );
    relays.publishProfile.mockImplementation(async () => {
      events.push("save");
      return Exit.succeed(undefined);
    });
    await offer(container);
    await buy(container, commands);
    expect(events).toEqual(["guard", "pay", "release", "save"]);
  });

  it.each([
    ["not an invoice", "lnbc1testinvoice"],
    ["a link", "https://attacker.example"],
    ["amountless", makeLightningInvoice("")],
    ["expired", makeLightningInvoice("20u", 0)],
  ])("offers no purchase for an invoice that is %s", async (_, invoice) => {
    stubServer(forSale(invoice));
    const { commands, container } = await mount();
    await offer(container);
    expect(purchaseButton(container)?.textContent).toBe("Purchase");
    await press(purchaseButton(container));
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
  });

  it("says a taken username is taken and offers nothing", async () => {
    stubServer(
      () =>
        new Response(
          JSON.stringify({
            error: true,
            message: "This username is already taken",
          }),
          { status: 400 },
        ),
    );
    const { container } = await mount();
    await offer(container);
    expect(container.textContent).toContain("This address is already taken.");
    expect(purchaseButton(container)?.getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("says when the identity already has a username", async () => {
    stubServer(
      () =>
        new Response(
          JSON.stringify({ error: true, message: "Username already set" }),
          { status: 400 },
        ),
    );
    const { container } = await mount();
    await offer(container);
    expect(container.textContent).toContain(
      "A custom lightning address is already set for this account.",
    );
  });

  it("shows why the check failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const { container } = await mount();
    await offer(container);
    expect(container.textContent).toContain("offline");
  });

  it("refuses a price above the balance", async () => {
    wallet.balance = 1999;
    stubServer(forSale(makeLightningInvoice()));
    const { commands, container } = await mount();
    await offer(container);
    expect(purchaseButton(container)?.textContent).toContain("2,000 sat");
    expect(purchaseButton(container)?.getAttribute("aria-disabled")).toBe(
      "true",
    );
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
  });

  it("refuses an invoice that expired since it was shown", async () => {
    stubServer(forSale(makeLightningInvoice("20u", 2)));
    const { commands, container } = await mount();
    await offer(container);
    await advance(2_000);
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "Invalid or expired payment invoice",
    );
  });

  it("forgets the claim at once when the wallet refused the payment before any melt", async () => {
    const fetcher = stubServer(forSale(makeLightningInvoice()));
    const { commands, container, registry } = await mount();
    commands.commands.payLightningInvoiceWithCashu.mockResolvedValue("notSent");
    await offer(container);
    await buy(container, commands);
    expect(claimsOf(fetcher)).toEqual([]);
    expect(claimedDialog()).toBeNull();
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).toBeNull();
  });

  it("claims a payment the wallet recorded as failed after its melt, and congratulates", async () => {
    const fetcher = stubServer(forSale(makeLightningInvoice()));
    const { commands, container } = await mount();
    commands.commands.payLightningInvoiceWithCashu.mockResolvedValue("unknown");
    wallet.melts = [{ status: "failed" }];
    await offer(container);
    await buy(container, commands);
    expect(claimsOf(fetcher)).toHaveLength(1);
    expect(claimedDialog()?.textContent).toContain("alice@linky.fit");
  });

  it("pays nothing when the username changed while npub.cash was asked for the identity's name", async () => {
    let answerInfo: () => void = () => {};
    const infoAnswered = new Promise<void>((resolve) => (answerInfo = resolve));
    const fetcher = vi.fn(async (url: string) => {
      if (url === INFO_URL) {
        await infoAnswered;
        return Response.json({ username: null });
      }
      return forSale(makeLightningInvoice())();
    });
    vi.stubGlobal("fetch", fetcher);
    const { commands, container, registry } = await mount();
    await offer(container);
    await press(purchaseButton(container));
    await typeInto(field(container), "bob");
    await act(async () => answerInfo());
    await advance(0);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).toBeNull();
  });

  it("pays nothing when the editor closed while npub.cash was asked for the identity's name", async () => {
    let answerInfo: () => void = () => {};
    const infoAnswered = new Promise<void>((resolve) => (answerInfo = resolve));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === INFO_URL) {
          await infoAnswered;
          return Response.json({ username: null });
        }
        return forSale(makeLightningInvoice())();
      }),
    );
    const { commands, container, registry } = await mount();
    await offer(container);
    await press(purchaseButton(container));
    await unmountAll();
    await act(async () => answerInfo());
    await advance(0);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).toBeNull();
  });

  it("keeps a claim that moved on to named while the give-up dialog was open", async () => {
    stubServer(
      forSale(makeLightningInvoice()),
      () =>
        new Response(
          JSON.stringify({
            error: true,
            message: "This username is already taken",
          }),
          { status: 400 },
        ),
    );
    wallet.melts = [{ status: "failed" }];
    relays.publishProfile.mockResolvedValue(Exit.fail("relays down"));
    const { commands, container, registry } = await mount();
    await offer(container);
    await buy(container, commands);
    await press(byTestId(container, "profile-own-ln-address-give-up"));
    const named = {
      phase: "named" as const,
      username: "alice",
      lightningAddress: "alice@linky.fit",
    };
    const kv = registry.get(platformAtom).kv;
    await act(async () => {
      writePendingOwnAddressClaim(kv, npub, named);
      registry.set(pendingOwnAddressClaimAtom(npub), named);
    });
    await press(
      byTestId(document.body, "profile-own-ln-address-give-up-confirm"),
    );
    expect(readPendingOwnAddressClaim(kv, npub)).toEqual(named);
    expect(
      byTestId(container, "profile-own-ln-address-pending")?.textContent,
    ).toBe(
      "alice@linky.fit: The address is yours. Your profile will show it as soon as it can be saved.",
    );
  });

  it("offers giving up a claim only once its invoice expired, and forgets it after the user confirms", async () => {
    const fetcher = stubServer(
      forSale(makeLightningInvoice()),
      () =>
        new Response(
          JSON.stringify({ error: true, message: "Invoice unpaid..." }),
          { status: 402 },
        ),
    );
    wallet.melts = [{ status: "failed" }];
    const { commands, container, registry } = await mount();
    await offer(container);
    await buy(container, commands);
    const giveUp = () => byTestId(container, "profile-own-ln-address-give-up");
    await advance(3_590_000);
    expect(giveUp()).toBeNull();
    await advance(20_000);
    expect(giveUp()?.textContent).toBe("Give up this claim");
    await press(giveUp());
    expect(document.body.textContent).toContain(
      "If the payment did go through, the name stays unclaimed.",
    );
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).not.toBeNull();
    await press(
      byTestId(document.body, "profile-own-ln-address-give-up-confirm"),
    );
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).toBeNull();
    expect(byTestId(container, "profile-own-ln-address-pending")).toBeNull();
    const asked = claimsOf(fetcher).length;
    await advance(10 * 60_000);
    expect(claimsOf(fetcher)).toHaveLength(asked);
  });

  it("does not offer giving up an expired claim the wallet knows it paid, while npub.cash has not refused it", async () => {
    wallet.invoice = makeLightningInvoice();
    stubServer(forSale(wallet.invoice), invoiceUnpaid);
    wallet.melts = [{ status: "paid" }];
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    await advance(3_610_000);
    expect(
      byTestId(container, "profile-own-ln-address-pending")?.textContent,
    ).toContain("alice@linky.fit");
    expect(byTestId(container, "profile-own-ln-address-give-up")).toBeNull();
  });

  it("does not offer giving up an expired claim whose payment is still pending, nor before the wallet is read", async () => {
    wallet.invoice = makeLightningInvoice();
    stubServer(forSale(wallet.invoice), invoiceUnpaid);
    wallet.melts = [{ status: "pending" }];
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    await advance(3_610_000);
    const giveUp = () => byTestId(container, "profile-own-ln-address-give-up");
    expect(giveUp()).toBeNull();

    wallet.melts = [{ status: "failed" }];
    wallet.inventoryLoaded = false;
    await advance(1_000);
    expect(giveUp()).toBeNull();
  });

  it("takes the way out away once the wallet starts paying the invoice while the note is shown", async () => {
    wallet.invoice = makeLightningInvoice();
    stubServer(forSale(wallet.invoice), invoiceUnpaid);
    wallet.melts = [{ status: "failed" }];
    const { commands, container, registry } = await mount();
    await offer(container);
    await buy(container, commands);
    await advance(3_610_000);
    const giveUp = () => byTestId(container, "profile-own-ln-address-give-up");
    expect(giveUp()).not.toBeNull();

    wallet.melts = [{ status: "failed" }, { status: "pending" }];
    const kv = registry.get(platformAtom).kv;
    const stored = readPendingOwnAddressClaim(kv, npub);
    // The live read model re-renders the note; here a copy of the same claim does.
    await act(async () => {
      if (stored) registry.set(pendingOwnAddressClaimAtom(npub), { ...stored });
    });
    expect(giveUp()).toBeNull();
  });

  it.each([
    ["is still pending", () => void (wallet.melts = [{ status: "pending" }])],
    ["cannot be read", () => void (wallet.commandsOpen = false)],
  ])(
    "keeps a claim given up while the wallet's payment of its invoice %s",
    async (_case, change) => {
      stubServer(forSale(makeLightningInvoice()), invoiceUnpaid);
      wallet.melts = [{ status: "failed" }];
      const { commands, container, registry } = await mount();
      await offer(container);
      await buy(container, commands);
      await advance(3_610_000);
      const kv = registry.get(platformAtom).kv;
      const stored = readPendingOwnAddressClaim(kv, npub);
      await press(byTestId(container, "profile-own-ln-address-give-up"));
      change();
      await press(
        byTestId(document.body, "profile-own-ln-address-give-up-confirm"),
      );
      await advance(0);
      expect(stored).not.toBeNull();
      expect(readPendingOwnAddressClaim(kv, npub)).toEqual(stored);
    },
  );

  it("keeps a claim given up after the wallet's records came to show its invoice paid", async () => {
    stubServer(forSale(makeLightningInvoice()), invoiceUnpaid);
    wallet.melts = [{ status: "failed" }];
    const { commands, container, registry } = await mount();
    await offer(container);
    await buy(container, commands);
    await advance(3_610_000);
    const kv = registry.get(platformAtom).kv;
    const stored = readPendingOwnAddressClaim(kv, npub);
    await press(byTestId(container, "profile-own-ln-address-give-up"));
    wallet.melts = [{ status: "paid" }];
    await press(
      byTestId(document.body, "profile-own-ln-address-give-up-confirm"),
    );
    await advance(0);
    expect(stored).not.toBeNull();
    expect(readPendingOwnAddressClaim(kv, npub)).toEqual(stored);
  });

  it("shows a refusal of a payment not known to be paid, with the way out at once", async () => {
    stubServer(
      forSale(makeLightningInvoice()),
      () =>
        new Response(
          JSON.stringify({
            error: true,
            message: "This username is already taken",
          }),
          { status: 400 },
        ),
    );
    wallet.melts = [{ status: "failed" }];
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    expect(
      byTestId(container, "profile-own-ln-address-pending")?.textContent,
    ).toBe("alice@linky.fit: This address is already taken.");
    expect(
      byTestId(container, "profile-own-ln-address-give-up"),
    ).not.toBeNull();
  });

  it("pays nothing when the identity's name could not be read before paying", async () => {
    const fetcher = stubServer(
      forSale(makeLightningInvoice()),
      finalizeOk,
      () => new Response("down", { status: 503 }),
    );
    const { commands, container, registry } = await mount();
    await offer(container);
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
    expect(claimsOf(fetcher)).toEqual([]);
    expect(container.textContent).toContain("Couldn't check availability.");
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).toBeNull();
  });

  it("pays nothing and completes the earlier purchase when another tab already bought this name", async () => {
    const fetcher = stubServer(
      forSale(makeLightningInvoice()),
      finalizeOk,
      () => Response.json({ username: "alice" }),
    );
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
    expect(claimsOf(fetcher)).toEqual([]);
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({ lud16: "alice@linky.fit" }),
    );
    expect(claimedDialog()?.textContent).toContain("alice@linky.fit");
  });

  it("pays nothing when the identity got another name meanwhile", async () => {
    stubServer(forSale(makeLightningInvoice()), finalizeOk, () =>
      Response.json({ username: "bob" }),
    );
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "A custom lightning address is already set for this account.",
    );
  });

  it("keeps a paid claim pending, shows it and offers no second purchase when npub.cash fails after the payment", async () => {
    stubServer(
      forSale(makeLightningInvoice()),
      () =>
        new Response(JSON.stringify({ error: true, message: "Server down" }), {
          status: 500,
        }),
    );
    const { commands, container, registry } = await mount();
    await offer(container);
    await buy(container, commands);
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).toHaveBeenCalledOnce();
    expect(
      byTestId(container, "profile-own-ln-address-pending")?.textContent,
    ).toBe("alice@linky.fit: Payment has not settled yet.");
    expect(relays.publishProfile).not.toHaveBeenCalled();
    expect(claimedDialog()).toBeNull();
    expect(
      readPendingOwnAddressClaim(registry.get(platformAtom).kv, npub),
    ).toMatchObject({ username: "alice", paymentToken: "original-token" });
    expect(purchaseButton(container)?.getAttribute("aria-disabled")).toBe(
      "true",
    );
    await press(purchaseButton(container));
    expect(
      commands.commands.payLightningInvoiceWithCashu,
    ).toHaveBeenCalledOnce();
  });

  it("has the claim stored before the wallet pays, so a reload right after the melt finds it", async () => {
    stubServer(forSale(makeLightningInvoice()), () => {
      throw new Error("the page reloaded");
    });
    const { commands, container, registry } = await mount();
    const kv = registry.get(platformAtom).kv;
    let storedWhilePaying: unknown = null;
    commands.commands.payLightningInvoiceWithCashu.mockImplementation(
      async () => {
        storedWhilePaying = readPendingOwnAddressClaim(kv, npub);
        return "paid";
      },
    );
    await offer(container);
    await buy(container, commands);
    expect(storedWhilePaying).toMatchObject({ username: "alice" });
    expect(readPendingOwnAddressClaim(kv, npub)).toMatchObject({
      username: "alice",
    });
  });

  it("keeps asking npub.cash while it reports the invoice unpaid, and completes once it stops, without a restart", async () => {
    let unpaid = true;
    const fetcher = stubServer(forSale(makeLightningInvoice()), () =>
      unpaid
        ? new Response(
            JSON.stringify({ error: true, message: "Invoice unpaid..." }),
            { status: 402 },
          )
        : finalizeOk(),
    );
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    await advance(60_000);
    expect(container.textContent).toContain("Payment has not settled yet.");
    expect(claimedDialog()).toBeNull();
    const asked = claimsOf(fetcher).length;
    expect(asked).toBeGreaterThan(3);
    unpaid = false;
    await advance(5 * 60_000);
    expect(claimsOf(fetcher)).toHaveLength(asked + 1);
    expect(claimedDialog()?.textContent).toContain("alice@linky.fit");
  });

  it("says the address is bought but the profile not yet updated while the profile cannot be saved", async () => {
    stubServer(forSale(makeLightningInvoice()));
    relays.publishProfile.mockResolvedValue(Exit.fail("relays down"));
    const { commands, container } = await mount();
    await offer(container);
    await buy(container, commands);
    expect(claimedDialog()).toBeNull();
    expect(
      byTestId(container, "profile-own-ln-address-pending")?.textContent,
    ).toBe(
      "alice@linky.fit: The address is yours. Your profile will show it as soon as it can be saved.",
    );
  });
});
