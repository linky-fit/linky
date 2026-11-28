import { createSlip39Share } from "@linky-fit/identity";
import { normalizeSlip39Input } from "@linky-fit/linky-core/utils/slip39Input";
import {
  createId,
  makeContactsRepository,
  type ContactsRepository,
} from "@linky-fit/linksync";
import { useHydrated, useRepositoryRows } from "@linky-fit/linksync/react";
import {
  Button,
  ListRow,
  Row,
  ScrollView,
  Screen,
  StatusLine,
  Text,
  TextField,
} from "@linky-fit/ui";
import { Stack } from "expo-router";
import { Effect } from "effect";
import { useMemo, useState, useSyncExternalStore } from "react";
import {
  deriveAppMnemonic,
  describeSyncState,
  openProofDatabase,
  startStallMonitor,
  type ProofDatabase,
} from "../../src/evoluProof";
import { runRuntimeChecks } from "../../src/runtimeChecks";

type Phase =
  | { readonly type: "idle" }
  | { readonly type: "busy"; readonly label: string }
  | { readonly type: "open"; readonly db: ProofDatabase }
  | { readonly type: "failed"; readonly error: string };

const elapsed = (since: number) => Math.round(performance.now() - since);

/** Dev-only proof that identity, linksync and Evolu run on this platform; stage 2 replaces it. */
export default function EvoluProof() {
  const [share, setShare] = useState("");
  const [phase, setPhase] = useState<Phase>({ type: "idle" });
  const [log, setLog] = useState<ReadonlyArray<string>>([]);
  const note = (line: string) => {
    console.log(`[evolu-proof] ${line}`);
    setLog((lines) => [...lines, line]);
  };

  const generate = () =>
    void Effect.runPromise(createSlip39Share()).then(setShare, (error) =>
      setPhase({ type: "failed", error: String(error) }),
    );

  const open = async () => {
    try {
      setPhase({ type: "busy", label: "Deriving identity" });
      let started = performance.now();
      const mnemonic = await deriveAppMnemonic(normalizeSlip39Input(share));
      note(`identity derived in ${elapsed(started)} ms`);
      (await runRuntimeChecks(mnemonic)).forEach(note);
      setPhase({ type: "busy", label: "Opening database" });
      const stalls = startStallMonitor();
      started = performance.now();
      const db = await openProofDatabase(mnemonic, (event) =>
        note(`event ${event._tag}`),
      );
      note(`store open in ${elapsed(started)} ms`);
      const stopHydration = db.store.subscribeHydration(() => {
        stopHydration();
        void Effect.runPromise(makeContactsRepository(db.store).all).then(
          (rows) => {
            note(
              `hydrated in ${elapsed(started)} ms with ${rows.length} contacts, longest JS stall ${stalls.longestMs()} ms`,
            );
            stalls.stop();
          },
        );
      });
      setPhase({ type: "open", db });
    } catch (error) {
      setPhase({ type: "failed", error: String(error) });
    }
  };

  return (
    <ScrollView flex={1} contentInsetAdjustmentBehavior="automatic">
      <Stack.Screen options={{ headerShown: true, title: "Evolu proof" }} />
      <Screen gap="$lg">
        {phase.type === "open" ? (
          <>
            <Text variant="caption">{share}</Text>
            <OpenDatabase db={phase.db} />
          </>
        ) : (
          <>
            <TextField
              label="SLIP-39 share"
              multiline
              value={share}
              onChangeText={setShare}
              autoCapitalize="none"
            />
            <Row gap="$sm">
              <Button variant="secondary" onPress={generate}>
                Generate
              </Button>
              <Button
                loading={phase.type === "busy"}
                disabled={share.trim() === ""}
                onPress={() => void open()}
              >
                Open
              </Button>
            </Row>
            {phase.type === "busy" ? (
              <StatusLine label={phase.label} busy rounded />
            ) : null}
            {phase.type === "failed" ? (
              <Text color="$dangerText">{phase.error}</Text>
            ) : null}
          </>
        )}
        {log.map((line, index) => (
          <Text key={index} variant="caption" color="$colorMuted">
            {line}
          </Text>
        ))}
      </Screen>
    </ScrollView>
  );
}

function OpenDatabase({ db }: { readonly db: ProofDatabase }) {
  const contacts = useMemo(() => makeContactsRepository(db.store), [db]);
  const rows = useRepositoryRows(contacts);
  const hydrated = useHydrated(db.store);
  const syncState = useSyncExternalStore(
    db.run.deps.syncState.subscribe,
    db.run.deps.syncState.get,
  );
  return (
    <>
      <StatusLine
        label={`${hydrated ? "Hydrated" : "Hydrating"} · ${describeSyncState(syncState)}`}
        busy={!hydrated}
        rounded
      />
      <Row gap="$sm">
        <Button onPress={() => void addContacts(contacts, 1)}>
          Add contact
        </Button>
        <Button
          variant="secondary"
          onPress={() => void addContacts(contacts, 100)}
        >
          Add 100
        </Button>
      </Row>
      <Text variant="label">{rows.length} contacts</Text>
      {rows.slice(0, 50).map((row) => (
        <ListRow key={row.id} title={row.name ?? row.id} />
      ))}
    </>
  );
}

const addContacts = async (contacts: ContactsRepository, count: number) => {
  const stamp = new Date().toISOString();
  for (let index = 0; index < count; index++)
    await Effect.runPromise(
      contacts.insert({
        id: createId<"Contact">(),
        name: count === 1 ? `Contact ${stamp}` : `Bulk ${stamp} #${index + 1}`,
      }),
    );
};
