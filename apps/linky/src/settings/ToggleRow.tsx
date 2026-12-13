import { ListRow, Spinner, Switch, Text, type IconName } from "@linky-fit/ui";

export function ToggleRow({
  icon,
  title,
  description,
  value,
  onValueChange,
  disabled,
  testID,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly description?: string;
  /** `undefined` while the stored value is still loading. */
  readonly value: boolean | undefined;
  readonly onValueChange: (value: boolean) => void;
  readonly disabled?: boolean;
  readonly testID: string;
}) {
  return (
    <ListRow
      icon={icon}
      title={title}
      description={
        description ? (
          <Text variant="caption" color="$colorMuted">
            {description}
          </Text>
        ) : undefined
      }
      testID={testID}
      trailing={
        value === undefined ? (
          <Spinner />
        ) : (
          <Switch
            accessibilityLabel={title}
            value={value}
            onValueChange={onValueChange}
            disabled={disabled}
          />
        )
      }
    />
  );
}
