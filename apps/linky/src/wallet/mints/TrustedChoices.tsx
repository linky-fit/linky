import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import { MintRow } from "./MintParts";
import { MintSignals } from "./MintRatings";

export function TrustedChoices({
  mints,
  select,
}: {
  readonly mints: readonly string[];
  readonly select: (mint: string) => void;
}) {
  const { ranked } = useMintDiscovery();
  return mints.map((mint) => (
    <MintRow
      key={mint}
      mint={mint}
      selected={false}
      description={
        <MintSignals row={ranked.find((row) => row.mint === mint)} />
      }
      onPress={() => select(mint)}
    />
  ));
}
