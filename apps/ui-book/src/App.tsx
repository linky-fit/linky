import { useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as U from "@linky-fit/ui";
import { useBookFonts } from "./fonts";
import { sections, tokenEntry } from "./sections";

type Look = U.ColorMode | "fazole";
const looks = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "fazole", label: "fazole" },
] as const satisfies readonly U.SegmentedOption<Look>[];

const all = [["Tokens", { "Token scales": tokenEntry }] as const, ...sections];

export default function App() {
  const [look, setLook] = useState<Look>("light");
  const [loaded, error] = useBookFonts();
  const mode: U.ColorMode = look === "fazole" ? "dark" : look;
  const page = (
    <>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor:
            U.themes[look === "fazole" ? "dark_fazole" : look].background,
        }}
      >
        {error ? (
          <U.Text>Font error: {error.message}</U.Text>
        ) : !loaded ? (
          <U.LoadingState label="Loading fonts" />
        ) : (
          <U.ScrollView flex={1} keyboardShouldPersistTaps="handled">
            <U.Screen
              width="100%"
              maxWidth="$contentWidth"
              alignSelf="center"
              gap="$xxl"
            >
              <U.Text variant="heading" role="heading">
                Linky UI book
              </U.Text>
              <U.SegmentedControl
                accessibilityLabel="Theme"
                value={look}
                options={looks}
                onValueChange={setLook}
              />
              {all.map(([title, entries]) => (
                <U.Stack key={title} gap="$xl" testID={`category-${title}`}>
                  <U.Text variant="heading" role="heading">
                    {title}
                  </U.Text>
                  {Object.entries(entries).map(([name, Example]) => (
                    <U.Stack key={name} gap="$md" testID={`entry-${name}`}>
                      <U.Text
                        variant="label"
                        role="heading"
                        color="$colorMuted"
                      >
                        {name}
                      </U.Text>
                      <Example mode={mode} />
                      <U.Divider />
                    </U.Stack>
                  ))}
                </U.Stack>
              ))}
            </U.Screen>
          </U.ScrollView>
        )}
      </SafeAreaView>
    </>
  );
  return (
    <GestureHandlerRootView>
      <SafeAreaProvider>
        {look === "fazole" ? (
          <U.UIProvider mode="dark" brand="fazole">
            {page}
          </U.UIProvider>
        ) : (
          <U.UIProvider mode={look}>{page}</U.UIProvider>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
