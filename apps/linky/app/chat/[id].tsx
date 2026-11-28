import { Screen, Text } from "@linky-fit/ui";
import { Stack, useLocalSearchParams } from "expo-router";

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen flex={1} gap="$lg">
      <Stack.Screen options={{ headerShown: true, title: id }} />
      <Text color="$colorMuted">Pushed stack screen for {id}.</Text>
    </Screen>
  );
}
