import * as Evolu from "@evolu/common";
import type { ProtocolQuotaError } from "@evolu/common/local-first";
import * as Lstr from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import type { LinkyScope, OwnerId, SettingKey } from "@linky-fit/linksync";
import * as E from "@linky-fit/linksync/evolu";
import { Effect, Option, Schema } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as Diag from "../diagnostics";
import * as Insp from "../inspector";
import { allowTestMintsByDefault, resolveAllowTestMints } from "../lib/wallet";
import type {
  KeyValuePort,
  PlatformPorts,
  SessionSecrets,
  SessionState,
} from "../platform";
import * as U from "../utils";

export const tag = <T extends string>(_tag: T) => ({ _tag });
export const fail = (detail: string) => ({ _tag: "Failed", detail }) as const;
export const keep = <A>(v: A) => Atom.keepAlive(Atom.make(v));
export const keepRead = <A>(f: (get: Atom.AtomContext) => A) =>
  Atom.keepAlive(Atom.readable(f));
export const selfOf = <A>(get: Atom.AtomContext) =>
  Option.getOrUndefined(get.self<A>());
export const errMsg = (e: unknown, fb = "unknown") =>
  U.getUnknownErrorMessage(e, fb);
export const trim = (s?: string | null) => (s ?? "").trim();
export const armAtoms = <A>(ms: number) => {
  const valueAtom = keep<A | null>(null);
  const commandsAtom = keepRead((get) => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const clr = () => (t !== null && clearTimeout(t), (t = null));
    get.addFinalizer(clr);
    return {
      arm: (v: A) => {
        clr();
        get.registry.set(valueAtom, v);
        t = setTimeout(
          () => ((t = null), get.registry.set(valueAtom, null)),
          ms,
        );
      },
      disarm: () => (clr(), get.registry.set(valueAtom, null)),
    };
  });
  return { commandsAtom, valueAtom };
};
export interface OwnerCommands<C> {
  readonly read: () => C;
}
export const ownerCommandsAtom = <C>() => keep<OwnerCommands<C> | null>(null);
export const asyncVal = <A, E>(r: AsyncResult.AsyncResult<A, E>) =>
  Option.getOrNull(AsyncResult.value(r));
export const logApp = (
  t: string,
  summary: string,
  payload: unknown = null,
  links?: Record<string, string | string[]>,
) => Insp.reportAppLog({ tag: t, summary, payload, ...(links && { links }) });
export const emitInspector = (row: Omit<Insp.InspectorRow, "at">): void => {
  if (Insp.getInspectorEmissionEnabled())
    Insp.reportInspectorRows([{ at: Date.now(), ...row }]);
};
type ResAtom<A, E = unknown> = Atom.Atom<AsyncResult.AsyncResult<A, E>>;
export const mapAsync2 = <A, B, E1, E2, R>(
  a: ResAtom<A, E1>,
  b: ResAtom<B, E2>,
  f: (a: A, b: B, get: Atom.AtomContext) => R,
) =>
  Atom.readable((get) =>
    AsyncResult.map(AsyncResult.all([get(a), get(b)]), ([x, y]) =>
      f(x, y, get),
    ),
  );
export const mapAsync3 = <A, B, C, E1, E2, E3, R>(
  a: ResAtom<A, E1>,
  b: ResAtom<B, E2>,
  c: ResAtom<C, E3>,
  f: (a: A, b: B, c: C, get: Atom.AtomContext) => R,
) =>
  Atom.readable((get) =>
    AsyncResult.map(AsyncResult.all([get(a), get(b), get(c)]), ([x, y, z]) =>
      f(x, y, z, get),
    ),
  );
export const platformAtom: Atom.Atom<PlatformPorts> = keepRead((get) =>
  Option.getOrThrowWith(
    get.self<PlatformPorts>(),
    () => new Error("platformAtom is seeded by makeAppRegistry"),
  ),
);
export const kvSeededAtom = <A>(
  read: (kv: KeyValuePort, ports: PlatformPorts) => A,
  persist?: (kv: KeyValuePort, value: A) => void,
  { persistSeed = false }: { readonly persistSeed?: boolean } = {},
): Atom.Writable<A> =>
  Atom.keepAlive(
    Atom.writable(
      (get) =>
        Option.getOrElse(get.self<A>(), () => {
          const p = get(platformAtom);
          const seed = read(p.kv, p);
          if (persistSeed) persist?.(p.kv, seed);
          return seed;
        }),
      (ctx, v: A) => (persist?.(ctx.get(platformAtom).kv, v), ctx.setSelf(v)),
    ),
  );
export const kvFlagAtom = (k: string) =>
  kvSeededAtom(
    (kv) => kv.getItem(k) === "1",
    (kv, d) => void (d && kv.setItem(k, "1")),
  );
export const lazyStateAtom = <A>(
  init: (get: Atom.AtomContext) => A,
): Atom.Writable<A> =>
  Atom.keepAlive(
    Atom.writable(
      (get) => Option.getOrElse(get.self<A>(), () => init(get)),
      (ctx, v: A) => ctx.setSelf(v),
    ),
  );
const emitSync = (
  t: string,
  summary: string,
  payload: unknown,
  links: Record<string, string | string[]> = {},
) => emitInspector({ channel: "evolu.sync", tag: t, summary, links, payload });
export const reportShardsSubscribed = (
  reason: "boot" | "rotation" | "background" | "forget",
  owners: readonly OwnerId[],
): void =>
  emitSync(
    "ShardsSubscribed",
    `Syncing the app owner and ${owners.length - 1} shards`,
    { reason, owners: owners.length },
    { owner: [...owners] },
  );
const reportLinkyEvoluEvent = (e: E.LinkyEvoluEvent): void => {
  Diag.diagLinksyncEvent(e);
  if (!Insp.getInspectorEmissionEnabled()) return;
  const s = (sum: string, p: unknown, o?: OwnerId | readonly OwnerId[]) =>
    emitSync(
      e._tag,
      sum,
      p,
      o ? { owner: typeof o === "string" ? o : [...o] } : {},
    );
  switch (e._tag) {
    case "UserRelaysMigrated":
      return logApp(
        "evolu.userServersMigrated",
        "Kept the configured Evolu servers that are not recommended",
        { ...e, legacyServerUrls: [...e.legacyServerUrls] },
      );
    case "ShardPointerRepairFailed":
      return logApp(
        "evolu.shardPointerRepairFailed",
        "Moving reset shard pointers back up failed",
        { error: errMsg(e.error) },
      );
    case "ShardsSubscribed":
      return reportShardsSubscribed(e.reason, e.owners);
    case "OwnerSyncFailed":
      return s(
        `An Evolu relay failed the owner's sync with ${e.error}`,
        { ownerId: e.ownerId, error: e.error },
        e.ownerId,
      );
    case "ShardRotated":
      return s(
        `${e.rotation.scope} shard pointer moved to index ${e.rotation.index}`,
        e.rotation,
        e.owner,
      );
    case "AccountHydrated":
      return s(
        `Account data arrived for the app owner and ${e.owners.length - 1} shards`,
        { owners: e.owners.length, sincePageLoadMs: performance.now() },
        e.owners,
      );
    case "OwnerDeleted":
      return s(
        "Local data for a forgotten shard owner was deleted",
        { ownerId: e.ownerId },
        e.ownerId,
      );
    case "WriteFailed":
      return s(
        `Evolu could not store a ${e.write.tables.join(", ")} write of ${e.write.rows} rows`,
        e.write,
        e.write.ownerIds,
      );
    case "WriteApplied":
      if (e.write.durationMs >= 250)
        emitSync(
          "WriteSlow",
          `A ${e.write.tables.join(", ")} write of ${e.write.rows} rows took ${e.write.durationMs} ms to apply`,
          e.write,
        );
      return;
    case "ReadSlow":
      return s(
        `An Evolu ${e.read.table} read of ${e.read.rows} rows took ${e.read.durationMs} ms (query ${e.read.queryMs} ms, map ${e.read.mapMs} ms)`,
        e.read,
      );
    case "ShardPointersRepaired":
      return Insp.reportInspectorRows(
        e.repairs.map(({ repair: r, owner }) => ({
          at: Date.now(),
          channel: "evolu.sync",
          tag: "ShardPointerRepaired",
          summary: `${r.scope} shard pointer moved back up from index ${r.from} to ${r.to}`,
          links: { owner },
          payload: r,
        })),
      );
    case "Trace":
      return;
  }
};
export type { SessionSecrets, SessionState };
export const sessionAtom = keep<SessionState>({ _tag: "SignedOut" });
export const sessionSecrets = (s: SessionState): SessionSecrets | null =>
  s._tag === "SignedIn" ? s.secrets : null;
export const currentNsecAtom = Atom.make(
  (get) => sessionSecrets(get(sessionAtom))?.nsec ?? null,
);
export const currentPubkeyAtom = Atom.make((get) => {
  const nsec = get(currentNsecAtom);
  return nsec ? (Lstr.identityFromNsec(nsec)?.pubkey ?? null) : null;
});
export const currentNpubAtom = Atom.make((get) => {
  const pk = get(currentPubkeyAtom);
  return pk === null ? null : Lstr.encodeNpub(pk);
});
export const evoluRelaySettingsAtom = keepRead((get) => {
  const { kv, config } = get.once(platformAtom);
  return E.makeEvoluRelaySettings(kv, {
    envDefaults: config.evoluRelayDefaults,
    recommended: U.loadRecommendedRelays(kv, config.recommendedRelays).evolu,
    hasStoredAccount:
      sessionSecrets(get.once(sessionAtom))?.appMnemonic != null,
    onEvent: reportLinkyEvoluEvent,
  });
});
export interface OpenedEvolu {
  readonly evolu: E.LinkyEvolu;
  readonly run: E.EvoluRun;
  readonly hasEvoluRelay: boolean;
  readonly memoryOnly: boolean;
  readonly onOwnerDeleted: (listener: (ownerId: OwnerId) => void) => () => void;
}
export const evoluAtom = keep<OpenedEvolu | null>(null);
export class AppMnemonicUnreadable extends Error {
  override readonly name = "AppMnemonicUnreadable";
  constructor() {
    super("Secure storage did not return the account key; reload to retry");
  }
}
export const openSessionEvolu = async (
  reg: AtomRegistry.AtomRegistry,
  run: E.EvoluRun,
  { memoryOnly }: { readonly memoryOnly: boolean },
): Promise<OpenedEvolu> => {
  const s = reg.get(sessionAtom);
  const sec = sessionSecrets(s);
  if (sec === null) throw new Error("Only a signed-in session opens Evolu");
  if (s._tag === "SignedIn" && s.degraded && s.unreadable.has("appMnemonic"))
    throw new AppMnemonicUnreadable();
  const relayUrls = reg.get(evoluRelaySettingsAtom).activeUrls();
  const hasEvoluRelay = E.toEvoluTransports(relayUrls).length > 0;
  const ls = new Set<(id: OwnerId) => void>();
  const t0 = performance.now();
  Diag.diag("evolu.open", { relayUrls, hasEvoluRelay, memoryOnly });
  const evolu = Diag.diagnoseEvolu(
    await E.openLinkyEvolu(run, {
      mnemonic: sec.appMnemonic,
      relayUrls,
      memoryOnly,
      onDatabaseDeleted: reg.get(platformAtom).lifecycle.reload,
      onOwnerDeleted: (id) => ls.forEach((l) => l(id)),
    }),
  );
  if (Diag.diagnosticsEnabled()) {
    const info = {
      ms: Diag.msSince(t0),
      name: evolu.name,
      appOwner: evolu.appOwner.id,
    };
    Diag.diag("evolu.opened", info);
    Diag.watchEvoluSync(run.deps.syncState, evolu.name);
  }
  const opened: OpenedEvolu = {
    evolu,
    run,
    hasEvoluRelay,
    memoryOnly,
    onOwnerDeleted: (l) => (ls.add(l), () => void ls.delete(l)),
  };
  reg.set(evoluAtom, opened);
  return opened;
};
export type EvoluServerStatus = "checking" | "connected" | "disconnected";
export type EvoluError = Evolu.EvoluError | ProtocolQuotaError;
export const evoluServersAtom = lazyStateAtom((get) => {
  const s = get(evoluRelaySettingsAtom);
  const configuredUrls: readonly string[] = [...s.configuredUrls()];
  const disabledUrls: readonly string[] = [...s.disabledUrls()];
  const statusByUrl: Readonly<Record<string, EvoluServerStatus>> = {};
  return { configuredUrls, disabledUrls, statusByUrl, reloadRequired: false };
});
export const evoluServerProbesReadyAtom = keep(false);
export const evoluLastErrorAtom = lazyStateAtom(
  (get): EvoluError | null => get(evoluAtom)?.run.deps.evoluError.get() ?? null,
);
export const evoluDatabaseInfoAtom = keep<{
  readonly bytes: number | null;
  readonly tableCounts: Readonly<Record<string, number | null>>;
  readonly historyCount: number | null;
  readonly updatedAtMs: number | null;
}>({ bytes: null, tableCounts: {}, historyCount: null, updatedAtMs: null });
export const newEvoluServerUrlAtom = keep("");
export const evoluWipeBusyAtom = keep(false);
export const evoluClearArm = armAtoms<true>(5000);
export const rotatingShardScopeAtom = keep<LinkyScope | null>(null);
export const evoluStorageCommandsAtom = ownerCommandsAtom<{
  readonly wipeEvoluStorage: () => Promise<void>;
}>();
export type IdentityProfileCheck =
  | { kind: "none" }
  | { kind: "found"; metadata: Lstr.ProfileMetadata }
  | { kind: "unchecked" };
export type IdentitySwitchTarget = "custom" | "default";
export type IdentityProfileSource = "linky" | "nostr";
export type NostrIdentitySource = "custom" | "derived";
type SwBase = {
  npub: string;
  pubkey: Lstr.Pubkey;
  target: IdentitySwitchTarget;
};
export type PendingIdentitySwitch =
  | (SwBase & { phase: "checking" | "switching" })
  | (SwBase & {
      phase: "choosing";
      check: Exclude<IdentityProfileCheck, { kind: "none" }>;
      lightningAddress: string;
      linkyProfile: Lstr.ProfileMetadata;
      nsec: string;
    });
export const nostrIdentitySourceAtom = lazyStateAtom<NostrIdentitySource>(
  (get) => U.getInitialNostrIdentitySource(get(platformAtom).kv),
);
export const pendingIdentitySwitchAtom = keep<PendingIdentitySwitch | null>(
  null,
);
type Sub = (listener: () => void) => () => void;
export interface LiveSource<A> {
  readonly all: Effect.Effect<A, unknown>;
  readonly subscribe: Sub;
}
const NO_ROWS: ReadonlyArray<never> = [];
export const changesAtom = <R, E>(repo: ResAtom<R, E>, sub: (r: R) => Sub) =>
  Atom.make((get): number => {
    const res = get(repo);
    if (!AsyncResult.isSuccess(res)) return 0;
    const bump = () =>
      // Dependents re-read after Evolu's change callback, not inside it.
      queueMicrotask(() =>
        get.setSelf(Option.getOrElse(get.self<number>(), () => 0) + 1),
      );
    get.addFinalizer(sub(res.value)(bump));
    return 0;
  });
export const liveAtom = <R, E, A>(
  repo: ResAtom<R, E>,
  source: (r: R) => LiveSource<A>,
  label?: string,
) => {
  const ch = changesAtom(repo, (r) => source(r).subscribe);
  return Atom.keepAlive(
    Atom.make((get) =>
      Effect.gen(function* () {
        get(ch);
        const cur = yield* get.result(repo);
        const t0 = performance.now();
        const v = yield* source(cur).all;
        if (label !== undefined) Diag.diagLiveRead(label, t0, v);
        return v;
      }),
    ),
  );
};
export const liveRowsAtom = <A>(live: ResAtom<ReadonlyArray<A>>) =>
  keepRead((get) => asyncVal(get(live)) ?? NO_ROWS);
export const liveTableAtom = <A, E>(
  repo: ResAtom<LiveSource<ReadonlyArray<A>>, E>,
  label?: string,
) => liveRowsAtom(liveAtom(repo, (r) => r, label));
export class SessionSignedOut extends Schema.TaggedError<SessionSignedOut>()(
  "SessionSignedOut",
  {},
) {}
// The store keeps this object, so the e2e rotation switch below reaches a running store.
const appScopes = { ...S.linkyScopes, messages: { ...S.linkyScopes.messages } };
export const setMessagesRotation = (enabled: boolean): void => {
  appScopes.messages.rotation = enabled
    ? { maxBytes: 256 * 1024, maxMutations: 8, cooldownMs: 0 }
    : S.linkyScopes.messages.rotation;
};
export const linkyStoreAtom = Atom.keepAlive(
  Atom.make((get) => {
    const o = get.once(evoluAtom);
    if (o === null) return Effect.fail(new SessionSignedOut());
    const { kv } = get.once(platformAtom);
    const t0 = performance.now();
    Diag.diag("store.open");
    return Effect.promise(() =>
      E.openLinkyStore(o.evolu, {
        syncState: o.run.deps.syncState,
        kv,
        scopes: appScopes,
        hasEvoluRelay: o.hasEvoluRelay,
        memoryOnly: o.memoryOnly,
        backgroundSubscribe: { batchSize: 4, delayMs: 250 },
        onOwnerDeleted: o.onOwnerDeleted,
        onEvent: reportLinkyEvoluEvent,
        trace: Diag.diagnosticsEnabled(),
      }).then((s) => (Diag.diagStoreOpened(s, t0), s)),
    );
  }),
);
export const readLinkyStore = (reg: AtomRegistry.AtomRegistry) =>
  Effect.runPromise(AtomRegistry.getResult(reg, linkyStoreAtom));
const repo = <R>(make: (s: S.LinkyStore) => R) =>
  Atom.keepAlive(Atom.mapResult(linkyStoreAtom, make));
export const appOwnerIdAtom = repo((s) => s.appOwner.id);
export const contactsRepositoryAtom = repo(S.makeContactsRepository);
export const conversationsRepositoryAtom = repo(S.makeConversationsRepository);
export const identityRepositoryAtom = repo(S.makeIdentityRepository);
export const inboxCursorsRepositoryAtom = repo(S.makeInboxCursorsRepository);
export const onchainTransfersRepositoryAtom = repo(
  S.makeOnchainTransfersRepository,
);
export const recurringPaymentsRepositoryAtom = repo(
  S.makeRecurringPaymentsRepository,
);
export const listingsRepositoryAtom = repo(S.makeListingsRepository);
export const hiddenListingsRepositoryAtom = repo(
  S.makeHiddenListingsRepository,
);
export const pinnedListingsRepositoryAtom = repo(
  S.makePinnedListingsRepository,
);
export const peerListingsRepositoryAtom = repo(S.makePeerListingsRepository);
export const settingsRepositoryAtom = repo(S.makeSettingsRepository);
export const transactionsRepositoryAtom = repo(S.makeTransactionsRepository);
export const unknownSendersRepositoryAtom = repo(
  S.makeUnknownSendersRepository,
);
export const walletRepositoryAtom = repo(S.makeWalletRepository);
const settingsCh = changesAtom(settingsRepositoryAtom, (s) => s.subscribe);
export const liveSettingAtom = <K extends SettingKey>(key: K) =>
  Atom.make((get) =>
    Effect.gen(function* () {
      get(settingsCh);
      return yield* (yield* get.result(settingsRepositoryAtom)).get(key);
    }),
  );
const allowTestMintsSettingAtom = Atom.keepAlive(
  liveSettingAtom("allowTestMints"),
);
export const allowTestMintsAtom = Atom.readable((get) => {
  const { isDev, mainMintUrl } = get(platformAtom).config;
  return resolveAllowTestMints(
    asyncVal(get(allowTestMintsSettingAtom)),
    allowTestMintsByDefault(isDev, mainMintUrl),
  );
});
