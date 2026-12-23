import { Effect } from "effect";
import { OperationId, UnixSeconds, type ProofId } from "../domain/primitives";
import { makeInMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { applyOperationPatch } from "../ports/inMemoryOperationStore";
import { applyProofWrite, proofReadsOf } from "../ports/inMemoryProofStore";
import { deriveStoreId } from "../ports/ids";
import { operationKeyOf, StoredOperation } from "../ports/OperationStore";
import type { OperationPatch } from "../ports/OperationStore";
import type { ProofWrite, StoredProof } from "../ports/ProofStore";
import type { Storage } from "./storage";

export type SyncedDevice = Storage;

type Write =
  | { readonly kind: "operation"; readonly row: StoredOperation }
  | {
      readonly kind: "patch";
      readonly id: OperationId;
      readonly patch: OperationPatch;
    }
  | { readonly kind: "proofs"; readonly batch: ProofWrite };

interface TimedWrite {
  readonly at: number;
  readonly write: Write;
}

/**
 * Two devices of one account: each has its own key-value store and sees its
 * own writes at once, the other's after `sync`. Every column keeps its latest
 * write, as Evolu merges them, because a sync replays all writes in order.
 */
export const syncedDevices = () => {
  let clock = 0;

  const makeDevice = () => {
    const log = new Set<TimedWrite>();
    let operations = new Map<OperationId, StoredOperation>();
    let proofs = new Map<ProofId, StoredProof>();

    const apply = (write: Write): ReadonlyArray<StoredProof> => {
      switch (write.kind) {
        case "operation":
          operations.set(
            write.row.id,
            new StoredOperation({
              ...write.row,
              // An insert omits empty fields, so the row keeps its counter.
              counter:
                write.row.counter ??
                operations.get(write.row.id)?.counter ??
                null,
            }),
          );
          return [];
        case "patch": {
          const current = operations.get(write.id);
          if (current !== undefined)
            operations.set(write.id, applyOperationPatch(current, write.patch));
          return [];
        }
        case "proofs":
          return applyProofWrite(proofs, write.batch, UnixSeconds.make(1));
      }
    };
    const record = (write: Write) => {
      clock += 1;
      log.add({ at: clock, write });
      return apply(write);
    };

    const all = Effect.sync(() => [...proofs.values()]);
    const device: SyncedDevice = {
      kv: makeInMemoryKeyValueStore(),
      operations: {
        insert: (operation) =>
          Effect.sync(() => {
            const id = OperationId.make(
              deriveStoreId(operationKeyOf(operation)),
            );
            const row = new StoredOperation({ ...operation, id });
            record({ kind: "operation", row });
            return row;
          }),
        update: (id, patch) =>
          Effect.sync(() => {
            record({ kind: "patch", id, patch });
          }),
        loadAll: Effect.sync(() => [...operations.values()]),
      },
      proofs: {
        write: (batch) => Effect.sync(() => record({ kind: "proofs", batch })),
        ...proofReadsOf(all),
        all,
      },
    };
    const replay = (from: Iterable<TimedWrite>) => {
      for (const write of from) log.add(write);
      operations = new Map();
      proofs = new Map();
      for (const { write } of [...log].sort((a, b) => a.at - b.at))
        apply(write);
    };
    return { device, log, replay };
  };

  const first = makeDevice();
  const second = makeDevice();
  return {
    devices: [first.device, second.device] as const,
    sync: () => {
      first.replay(second.log);
      second.replay(first.log);
    },
  };
};
