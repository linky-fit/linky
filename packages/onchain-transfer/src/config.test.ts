import {
  AppDataEvent,
  AppDataIdentifier,
  EventId,
  SignedPlainEvent,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Option } from "effect";
import {
  decodeOnchainConfig,
  isClientVersionSupported,
  onchainConfigDraft,
  serviceFeeBasisPoints,
  type OnchainConfig,
} from "./config";
import {
  DEFAULT_MAX_RECEIVE_AMOUNT,
  DEFAULT_TRANSFER_AMOUNTS,
  ONCHAIN_CONFIG_IDENTIFIER,
} from "./constants";

const config: OnchainConfig = {
  v: 1,
  feeBasisPoints: 100,
  paused: false,
  description: "Transfers within 24 hours.",
  amounts: DEFAULT_TRANSFER_AMOUNTS,
  maxReceiveAmount: DEFAULT_MAX_RECEIVE_AMOUNT,
  mintUrl: "https://cashu.cz",
  network: "mainnet",
  explorerUrl: "https://mempool.space",
};

const operator = makeIdentity();

const eventWith = (
  content: string,
  identifier: AppDataIdentifier = ONCHAIN_CONFIG_IDENTIFIER,
): AppDataEvent => {
  const eventId = EventId.make("ab".repeat(32));
  const createdAt = UnixSeconds.make(1_700_000_000);
  const tags = [["d", identifier]];
  return new AppDataEvent({
    eventId,
    author: operator.pubkey,
    identifier,
    tags,
    content,
    createdAt,
    event: new SignedPlainEvent({
      id: eventId,
      pubkey: operator.pubkey,
      created_at: createdAt,
      kind: 30078,
      tags,
      content,
      sig: "cd".repeat(64),
    }),
  });
};

describe("on-chain config", () => {
  it("publishes in the config slot and reads back", () => {
    const draft = onchainConfigDraft(config);
    expect(draft.identifier).toBe("linky.onchain-transfer:config");
    expect(draft.tags).toEqual([]);
    expect(decodeOnchainConfig(eventWith(draft.content))).toEqual(
      Option.some(config),
    );
  });
});

describe("service fee per direction", () => {
  it("charges each direction its own fee and falls back to the shared one", () => {
    const twoFees = {
      ...config,
      feeBasisPoints: 150,
      sendFeeBasisPoints: 150,
      receiveFeeBasisPoints: 50,
    };
    expect(serviceFeeBasisPoints(twoFees, "send")).toBe(150);
    expect(serviceFeeBasisPoints(twoFees, "receive")).toBe(50);
    expect(serviceFeeBasisPoints(config, "receive")).toBe(100);
    const event = eventWith(onchainConfigDraft(twoFees).content);
    expect(Option.getOrNull(decodeOnchainConfig(event))).toEqual(twoFees);
  });
});

describe("minClientVersion", () => {
  it("lets a Linky of the minimum version or newer transfer", () => {
    const withMinimum: OnchainConfig = {
      ...config,
      minClientVersion: "26.10.7",
    };
    expect(isClientVersionSupported(config, "0.0.0")).toBe(true);
    expect(isClientVersionSupported(withMinimum, "26.10.7")).toBe(true);
    expect(isClientVersionSupported(withMinimum, "26.10.12")).toBe(true);
    expect(isClientVersionSupported(withMinimum, "26.11.1")).toBe(true);
    expect(isClientVersionSupported(withMinimum, "27.1.1")).toBe(true);
    expect(isClientVersionSupported(withMinimum, "26.10.6")).toBe(false);
    expect(isClientVersionSupported(withMinimum, "26.9.20")).toBe(false);
    expect(isClientVersionSupported(withMinimum, "test")).toBe(false);
  });
});
