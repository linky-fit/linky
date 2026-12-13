const msg =
  "UI comes from @linky-fit/ui; add a missing element to packages/ui.";
/**
 * @typedef {import("eslint").Rule.Node & { name: { type: string; name: string } }} JsxNode
 * @typedef {JsxNode & { parent: JsxNode }} JsxAttr
 */
const rule = {
  /** @type {import("eslint").Rule.RuleMetaData} */
  meta: {
    type: "problem",
    docs: { description: "Require UI elements and icons from @linky-fit/ui." },
    schema: [
      {
        type: "object",
        properties: { allow: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      element: `Do not render <{{name}}>. ${msg}`,
      className: `Do not style with className. ${msg}`,
      style: `Do not set style on <{{name}}>; use token props. ${msg}`,
      icons: "Take icons from @linky-fit/ui (<Icon name=…>), not lucide-react.",
    },
  },
  /** @param {import("eslint").Rule.RuleContext} ctx */
  create(ctx) {
    const allowed = new Set(ctx.options[0]?.allow ?? []);
    return {
      /** @param {JsxNode} node */
      JSXOpeningElement(node) {
        const n = node.name.name;
        if (
          node.name.type === "JSXIdentifier" &&
          /^[a-z]/.test(n) &&
          !allowed.has(n)
        )
          ctx.report({ node, messageId: "element", data: { name: n } });
      },
      /** @param {JsxAttr} node */
      JSXAttribute(node) {
        if (node.name.name === "className")
          ctx.report({ node, messageId: "className" });
        else if (node.name.name === "style")
          ctx.report({
            node,
            messageId: "style",
            data: { name: node.parent.name.name },
          });
      },
      /** @param {import("eslint").Rule.Node & { source: { value: unknown } }} node */
      ImportDeclaration(node) {
        if (/^lucide-react($|\/)/.test(String(node.source.value)))
          ctx.report({ node, messageId: "icons" });
      },
    };
  },
};
export const uiOnlyPlugin = {
  meta: { name: "linky-ui" },
  rules: { "ui-only": rule },
};
