const nativeSources = new Set(["react-native", "react-native-reanimated"]);

/**
 * ESTree types leave out JSX, so the node shapes the rule reads are declared here.
 * @typedef {{ name: string; object?: JsxName }} JsxName
 * @typedef {import("eslint").Rule.Node & { name: JsxName; parent: { name: JsxName } }} JsxAttributeNode
 */

/**
 * @param {JsxName} name
 * @returns {string}
 */
const rootName = (name) => (name.object ? rootName(name.object) : name.name);

const nativeOnLayout = {
  /** @type {import("eslint").Rule.RuleMetaData} */
  meta: {
    type: "problem",
    docs: {
      description: "Measure with React Native's views, never Tamagui's.",
    },
    schema: [],
    messages: {
      native:
        "Tamagui reports only the first layout on the web (packages/ui/src/config.ts); put onLayout on a View from react-native.",
    },
  },
  /** @param {import("eslint").Rule.RuleContext} context */
  create(context) {
    const native = new Set();
    return {
      /** @param {import("eslint").Rule.Node & { source: { value: unknown }; specifiers: Array<{ local: { name: string } }> }} node */
      ImportDeclaration(node) {
        if (!nativeSources.has(String(node.source.value))) return;
        for (const { local } of node.specifiers) native.add(local.name);
      },
      /** @param {JsxAttributeNode} node */
      JSXAttribute(node) {
        if (
          node.name.name === "onLayout" &&
          !native.has(rootName(node.parent.name))
        )
          context.report({ node, messageId: "native" });
      },
    };
  },
};

export const nativeOnLayoutPlugin = {
  meta: { name: "linky-layout" },
  rules: { "native-on-layout": nativeOnLayout },
};
