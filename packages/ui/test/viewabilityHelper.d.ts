// The viewability rules FlatList applies on the web, which tests run its row geometry through.
declare module "react-native-web/dist/vendor/react-native/ViewabilityHelper" {
  import type { ViewabilityConfig } from "react-native";

  export default class ViewabilityHelper {
    constructor(config: ViewabilityConfig);
    computeViewableItems<T>(
      props: {
        readonly data: ReadonlyArray<T>;
        readonly getItemCount: () => number;
      },
      scrollOffset: number,
      viewportHeight: number,
      getFrameMetrics: (
        index: number,
      ) => { readonly offset: number; readonly length: number } | undefined,
    ): number[];
  }
}
