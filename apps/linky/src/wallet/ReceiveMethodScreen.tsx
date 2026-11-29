import { useAtom } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { receiveMethodAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import {
  RECEIVE_METHOD_HINT_KEYS,
  RECEIVE_METHOD_LABEL_KEYS,
  RECEIVE_METHODS,
} from "@linky-fit/linky-core/utils/receiveMethod";
import { ListRow, Section } from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";

const ROUTE = { kind: "settingsReceiveMethod" } as const;

/** How the receive button takes money in. */
export function ReceiveMethodScreen() {
  const { t } = useTranslation();
  const [receiveMethod, setReceiveMethod] = useAtom(receiveMethodAtom);
  return (
    <AppScreen route={ROUTE}>
      <Section grouped>
        {RECEIVE_METHODS.map((method) => (
          <ListRow
            key={method}
            testID={`receive-method-${method}`}
            title={t(RECEIVE_METHOD_LABEL_KEYS[method])}
            description={t(RECEIVE_METHOD_HINT_KEYS[method])}
            selected={receiveMethod === method}
            onPress={() => setReceiveMethod(method)}
            chevron={false}
          />
        ))}
      </Section>
    </AppScreen>
  );
}
