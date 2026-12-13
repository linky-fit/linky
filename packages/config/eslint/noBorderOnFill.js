const bwKey = /^border(Top|Right|Bottom|Left|Start|End)?Width$/;
/**
 * @typedef {{ type: string; name?: string; value?: unknown; expression?: unknown }} Node
 * @typedef {{ key: Node; value: Node }} KV
 */
/** @param {Node | null | undefined} n @returns {unknown} */
const lit = (n) =>
  n?.type === "Literal"
    ? n.value
    : n?.type === "JSXExpressionContainer"
      ? lit(/** @type {Node} */ (n.expression))
      : undefined;
/** @param {KV[]} ps */
const violates = (ps) => {
  const fill = ps.find(({ key }) => key.name === "backgroundColor");
  const c = fill && lit(fill.value);
  return (
    fill !== undefined &&
    c !== "$transparent" &&
    c !== "transparent" &&
    ps.some(({ key: k, value: v }) => {
      const val = lit(v);
      return (
        (bwKey.test(String(k.name)) && val !== 0 && val !== "0") ||
        (k.name === "border" && val !== "none")
      );
    })
  );
};
const rule = {
  /** @type {import("eslint").Rule.RuleMetaData} */
  meta: {
    type: "problem",
    docs: { description: "No outline on filled areas." },
    schema: [],
    messages: {
      border:
        "Do not draw a border on a filled area; let the fill, spacing or a shadow separate it.",
    },
  },
  /** @param {import("eslint").Rule.RuleContext} ctx */
  create(ctx) {
    /** @param {import("eslint").Rule.Node} node @param {KV[]} ps */
    const check = (node, ps) => {
      if (violates(ps)) ctx.report({ node, messageId: "border" });
    };
    return {
      /** @param {import("eslint").Rule.Node & { attributes: Array<{ type: string; name: Node; value: Node }> }} n */
      JSXOpeningElement: (n) =>
        check(
          n,
          n.attributes
            .filter((a) => a.type === "JSXAttribute")
            .map((a) => ({ key: a.name, value: a.value })),
        ),
      /** @param {import("eslint").Rule.Node & { properties: Array<{ type: string; key: Node; value: Node }> }} n */
      ObjectExpression: (n) =>
        check(
          n,
          n.properties
            .filter((p) => p.type === "Property")
            .map((p) => ({
              key:
                p.key.type === "Literal"
                  ? { type: "Identifier", name: String(p.key.value) }
                  : p.key,
              value: p.value,
            })),
        ),
    };
  },
};
export const noBorderOnFillPlugin = {
  meta: { name: "linky-style" },
  rules: { "no-border-on-fill": rule },
};
