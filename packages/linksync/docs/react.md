# React

`@linky-fit/linksync/react` binds a component to the store. React is a peer dependency of this entry only; the main entry stays framework-free.

```ts
import { useHydrated, useRepositoryRows } from "@linky-fit/linksync/react";

const records = useRepositoryRows(transactions); // ReadonlyArray<TransactionRecord>
const hydrated = useHydrated(store); // false until the store is hydrated
```

`useLiveValue(source, initial)` is the general form: a `LiveSource` is anything with an `all` effect and a `subscribe(listener)` that returns an unsubscribe. Every repository is one, and a store query paired with the matching subscription makes another. Pass a stable source (a memoized repository, or `useMemo` around an ad hoc pair); a new object every render re-subscribes every render.

For a write that needs a [complete](./core.md#completeness) scope, read the rows and the check through one source, the check first, so the component never pairs a true answer with older rows:

```ts
const source = useMemo(
  () => ({
    all: Effect.flatMap(store.complete("contacts"), (complete) =>
      Effect.map(contacts.all, (rows) => ({ rows, complete })),
    ),
    subscribe: (listener: () => void) => {
      const unsubscribeRows = contacts.subscribe(listener);
      const unsubscribeComplete = store.subscribeComplete("contacts", listener);
      return () => {
        unsubscribeRows();
        unsubscribeComplete();
      };
    },
  }),
  [contacts, store],
);
const { rows, complete } = useLiveValue(source, { rows: [], complete: false });
```

The hooks do not suspend: the first render shows `initial` (`[]` for `useRepositoryRows`, `false` for `useHydrated`) for one round trip to the database. Reads are sequenced, so a slow earlier read cannot overwrite a later one. Scope subscriptions also fire after pointer changes and explicit forgetting, so a mounted conversation drops forgotten history without a reload.
