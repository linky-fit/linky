import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ContactFormState } from "@linky-fit/linky-core/types/appTypes";
import {
  getContactFormGroups,
  normalizeContactGroups,
} from "@linky-fit/linky-core/utils/contactGroups";
import {
  Chip,
  Row,
  ScrollView,
  Stack,
  Text,
  TextField,
  useTourTarget,
} from "@linky-fit/ui";
import type { ReactNode } from "react";

/** The profile's own value beside the field's action, shown while the typed value differs. */
const publicValueAndAction = (
  publicValue: string | undefined,
  action: ReactNode,
): ReactNode =>
  action ? (
    <Row gap="$xs" flexShrink={1}>
      {publicValue ? (
        <Text
          variant="caption"
          color="$colorMuted"
          numberOfLines={1}
          flexShrink={1}
        >
          {publicValue}
        </Text>
      ) : null}
      {action}
    </Row>
  ) : (
    publicValue
  );

/** A contact's name, npub, lightning address and groups. */
export function ContactFields({
  form,
  groupNames,
  includeNpub = false,
  lightningAction,
  lightningPlaceholder,
  lightningPublicValue,
  nameAction,
  namePlaceholder,
  namePublicValue,
  setForm,
}: {
  readonly form: ContactFormState;
  readonly groupNames: ReadonlyArray<string>;
  readonly includeNpub?: boolean;
  readonly lightningAction?: ReactNode;
  readonly lightningPlaceholder?: string;
  /** Shown inside the field when the typed value differs from it. */
  readonly lightningPublicValue?: string;
  readonly nameAction?: ReactNode;
  readonly namePlaceholder?: string;
  readonly namePublicValue?: string;
  readonly setForm: (value: ContactFormState) => void;
}) {
  const groupTarget = useTourTarget("contact-group");
  const { t } = useTranslation();
  const allGroups = normalizeContactGroups([...form.groups, ...groupNames]);
  const addGroup = (group: string) =>
    setForm({
      ...form,
      groups: normalizeContactGroups([...form.groups, group]),
    });
  const commitGroupInput = (groupInput: string) =>
    setForm({
      ...form,
      groupInput: "",
      groups: getContactFormGroups({ ...form, groupInput }),
    });
  const removeGroup = (value: string) =>
    setForm({
      ...form,
      groups: form.groups.filter((group) => group !== value),
    });

  return (
    <Stack gap="$md">
      <TextField
        label={t("name")}
        value={form.name}
        onChangeText={(name) => setForm({ ...form, name })}
        placeholder={namePlaceholder ?? t("namePlaceholder")}
        trailing={publicValueAndAction(namePublicValue, nameAction)}
        testID="contact-name"
      />
      {includeNpub ? (
        <TextField
          label={t("npub")}
          value={form.npub}
          onChangeText={(npub) => setForm({ ...form, npub })}
          placeholder={t("npubPlaceholder")}
          autoCapitalize="none"
          autoCorrect={false}
          testID="contact-npub"
        />
      ) : null}
      <TextField
        label={t("lightningAddress")}
        value={form.lnAddress}
        onChangeText={(lnAddress) => setForm({ ...form, lnAddress })}
        placeholder={lightningPlaceholder ?? t("lightningAddressPlaceholder")}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        trailing={publicValueAndAction(lightningPublicValue, lightningAction)}
        testID="contact-ln-address"
      />
      <Stack gap="$xs" ref={groupTarget}>
        <Text variant="label" color="$colorSubtle">
          {t("group")}
        </Text>
        {allGroups.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Row gap="$sm" role="group" aria-label={t("group")}>
              {allGroups.map((group) => {
                const isSelected = form.groups.includes(group);
                return (
                  <Chip
                    key={group}
                    label={group}
                    selected={isSelected}
                    onPress={() =>
                      isSelected ? removeGroup(group) : addGroup(group)
                    }
                  />
                );
              })}
            </Row>
          </ScrollView>
        ) : null}
        <TextField
          label={t("group")}
          hideLabel
          value={form.groupInput}
          onChangeText={(text) => {
            // A comma closes the group typed before it, as Enter does.
            if (text.endsWith(",")) commitGroupInput(text.slice(0, -1));
            else setForm({ ...form, groupInput: text });
          }}
          onBlur={() => commitGroupInput(form.groupInput)}
          onSubmitEditing={() => commitGroupInput(form.groupInput)}
          submitBehavior="submit"
          placeholder={t("groupPlaceholder")}
          testID="contact-group"
        />
      </Stack>
    </Stack>
  );
}
