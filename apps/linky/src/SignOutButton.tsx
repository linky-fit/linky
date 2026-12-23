import { RegistryContext } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { localizedErrorKey } from "@linky-fit/linky-core/utils/localizedError";
import { Button, Stack, Text } from "@linky-fit/ui";
import { useContext, useState } from "react";
import { signOut } from "./signOut";

/** Logs out, or shows why erasing this device's data failed. */
export function SignOutButton() {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<I18nKey | null>(null);
  return (
    <Stack gap="$xs">
      <Button
        variant="secondary"
        loading={signingOut}
        onPress={() => {
          setSigningOut(true);
          setError(null);
          signOut(registry).catch((cause: unknown) => {
            setSigningOut(false);
            setError(localizedErrorKey(cause, "logoutNotStarted"));
          });
        }}
      >
        {t("logout")}
      </Button>
      {error === null ? null : <Text color="$dangerText">{t(error)}</Text>}
    </Stack>
  );
}
