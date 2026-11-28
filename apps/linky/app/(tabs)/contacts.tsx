import { ListRow, Screen, Text } from "@linky-fit/ui";
import { useRouter } from "expo-router";

export default function Contacts() {
  const router = useRouter();
  return (
    <Screen flex={1} gap="$lg">
      <Text variant="heading">Contacts</Text>
      <ListRow
        title="Alice"
        onPress={() =>
          router.push({ pathname: "/chat/[id]", params: { id: "alice" } })
        }
      />
    </Screen>
  );
}
