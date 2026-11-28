import { Button, Screen, Stack, Text } from "@linky-fit/ui";
import { useRouter } from "expo-router";

export default function SignedOut() {
  const router = useRouter();
  return (
    <Screen flex={1} justifyContent="center" gap="$lg">
      <Text variant="display">Linky</Text>
      <Text color="$colorMuted">Signed-out placeholder.</Text>
      <Stack gap="$sm">
        <Button onPress={() => router.replace("/contacts")}>Continue</Button>
        <Button variant="secondary" onPress={() => router.push("/dev/evolu")}>
          Evolu proof
        </Button>
      </Stack>
    </Screen>
  );
}
