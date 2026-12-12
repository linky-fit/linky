import * as S from "@linky-fit/linksync";
import { Effect } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vitest";
import { signedInSession, testPlatformPorts } from "../../testing/appRegistry";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { platformAtom } from "../platform";
import { sessionAtom } from "../session/session";
import { linkyStoreAtom } from "../session/store";
import { walletOperationsAtom } from "../wallet/history";
import { contactMessagesAtom, isShownInChatAtom } from "./readModel";
const flush = () => new Promise<void>((r) => setTimeout(r, 10));
const run = Effect.runPromise;
const s100 = S.NonEmptyString100.orThrow;
const s1000 = S.NonEmptyString1000.orThrow;
const pos = S.PositiveInt.orThrow;
const makeReg = (store: S.LinkyStore) =>
  AtomRegistry.make({
    initialValues: [
      Atom.initialValue(platformAtom, testPlatformPorts()),
      Atom.initialValue(
        sessionAtom,
        signedInSession({
          cashuMnemonic:
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        }),
      ),
      Atom.initialValue(linkyStoreAtom, AsyncResult.success(store)),
    ],
  });
describe("read-model referential stability", () => {
  it("keeps contactMessagesAtom and isShownInChatAtom stable across markSeen and renames", async () => {
    const { store } = makeTestLinkyStore();
    const cs = S.makeContactsRepository(store);
    const cv = S.makeConversationsRepository(store);
    const cid = S.createId<"Contact">();
    await run(cs.insert({ id: cid, name: "Alice" }));
    const conv = await run(cv.ensureDirect(cid));
    await run(
      cv.messages.insert({
        id: S.createId<"Message">(),
        conversationId: conv.id,
        direction: "in",
        content: "hi",
        wrapId: "w1",
        createdAtSec: 1_700_000_100,
      }),
    );
    const reg = makeReg(store);
    const stop = [reg.mount(contactMessagesAtom), reg.mount(isShownInChatAtom)];
    await flush();
    const msgs = reg.get(contactMessagesAtom);
    const shown = reg.get(isShownInChatAtom);
    expect(msgs).toHaveLength(1);
    await run(cv.markSeen(conv.id, 1_700_000_200));
    await flush();
    expect(reg.get(contactMessagesAtom)).toBe(msgs);
    await run(cs.update(cid, { name: "Alice 2" }));
    await flush();
    expect(reg.get(contactMessagesAtom)).toBe(msgs);
    expect(reg.get(isShownInChatAtom)).toBe(shown);
    stop.forEach((s) => s());
  });
  it("keeps walletOperationsAtom reference stable when only proofs change", async () => {
    const { store } = makeTestLinkyStore();
    await run(
      store.insert("cashu", "cashuOperation", {
        id: S.createId<"CashuOperation">(),
        kind: s100("send"),
        status: s100("issued"),
        mint: s1000("https://mint.example"),
        unit: s100("sat"),
        amount: pos(8),
        createdAtSec: pos(1_700_000_100),
        tokenText: S.NonEmptyString.orThrow("cashuBtest"),
      }),
    );
    const reg = makeReg(store);
    const stop = reg.mount(walletOperationsAtom);
    await vi.waitFor(() =>
      expect(reg.get(walletOperationsAtom)).toHaveLength(1),
    );
    const before = reg.get(walletOperationsAtom);
    await run(
      store.insert("cashu", "cashuProof", {
        id: S.createId<"CashuProof">(),
        mint: s1000("https://mint.example"),
        unit: s100("sat"),
        keysetId: s100("00ad268c4d1f5826"),
        amount: pos(8),
        secret: s1000("s1"),
        c: s1000("02" + "1".repeat(64)),
        state: s100("ready"),
      }),
    );
    await flush();
    expect(reg.get(walletOperationsAtom)).toBe(before);
    stop();
  });
});
