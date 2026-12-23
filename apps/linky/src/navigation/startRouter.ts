// expo-router/entry with a root whose screens can be retried when they fail to download.
import "@expo/metro-runtime";
import { renderRootComponent } from "expo-router/build/renderRootComponent";
import { RouterRoot } from "./RouterRoot";

renderRootComponent(RouterRoot);
