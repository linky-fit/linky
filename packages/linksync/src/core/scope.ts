export type ForgetPolicy = "never" | { readonly keepNewest: number };

export interface RotationRule {
  readonly maxBytes: number;
  readonly maxMutations: number;
  readonly cooldownMs: number;
}

export interface AppScope<Table extends string> {
  readonly owner: "app";
  readonly tables: ReadonlyArray<Table>;
}

export interface ShardScope<Table extends string> {
  readonly owner: "shard";
  readonly tables: ReadonlyArray<Table>;
  readonly rotation: RotationRule | null;
  readonly forget: ForgetPolicy;
}

export type ScopeDefinition<Table extends string> =
  | AppScope<Table>
  | ShardScope<Table>;

export type ScopeRegistry<Table extends string = string> = Readonly<
  Record<string, ScopeDefinition<Table>>
>;

export const appScope = <Table extends string>(
  tables: ReadonlyArray<Table>,
): AppScope<Table> => ({ owner: "app", tables });

export const shardScope = <Table extends string>(
  definition: Omit<ShardScope<Table>, "owner">,
): ShardScope<Table> => ({ owner: "shard", ...definition });

const range = (first: number, last: number): ReadonlyArray<number> =>
  first > last
    ? []
    : Array.from({ length: last - first + 1 }, (_, i) => first + i);

export const keepNewest = (scope: ScopeDefinition<string>): number =>
  scope.owner === "shard" && scope.forget !== "never"
    ? scope.forget.keepNewest
    : Infinity;

const firstKept = (scope: ScopeDefinition<string>, active: number): number =>
  Math.max(0, active - keepNewest(scope) + 1);

export const visibleIndexes = (
  scope: ScopeDefinition<string>,
  activeIndex: number,
): ReadonlyArray<number> =>
  scope.owner === "app"
    ? [0]
    : range(firstKept(scope, activeIndex), activeIndex);

export const forgottenIndexes = (
  scope: ScopeDefinition<string>,
  activeIndex: number,
): ReadonlyArray<number> => range(0, firstKept(scope, activeIndex) - 1);
