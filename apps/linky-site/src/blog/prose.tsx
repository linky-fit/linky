import * as UI from "@linky-fit/ui";
import { size } from "@linky-fit/ui/tokens";
import { Fragment, type ReactNode } from "react";
import { Heading } from "../SiteLayout";
import { screens, type Screen } from "../landing/copy";
import { Phone } from "../landing/parts";
import "./prose.css";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const screenSet: ReadonlySet<string> = new Set(screens);
const isScreen = (v: string): v is Screen => screenSet.has(v);
const INLINE_RE = /\*\*([^*]+)\*\*|\{\{([^}]+)\}\}|\[([^\]]+)\]\(([^)]+)\)/gu;

function inlineNodes(text: string): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const [, bold, chip, label, href] = m;
    out.push(
      bold ? (
        <T key={m.index} bold>
          {bold}
        </T>
      ) : chip ? (
        <T
          key={m.index}
          render={<span />}
          display="inline"
          color="$colorStrong"
          backgroundColor="$neutralSoft"
          borderRadius="$sm"
          paddingHorizontal="$xs"
        >
          {chip}
        </T>
      ) : (
        <UI.TextLink key={m.index} href={href ?? ""}>
          {label}
        </UI.TextLink>
      ),
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length === 1 ? out[0] : out;
}

const fig = (content: ReactNode, caption: string) => (
  <S
    render={<figure />}
    alignItems="center"
    gap="$lg"
    paddingVertical="$lg"
    margin="$none"
  >
    {content}
    <T
      render={<figcaption />}
      variant="caption"
      color="$colorMuted"
      textAlign="center"
    >
      {caption}
    </T>
  </S>
);

const shot = (src: string, alt: string, caption: string) =>
  fig(
    <UI.DeviceFrame width="$qr">
      <UI.Image
        src={src}
        alt={alt}
        width="100%"
        height="100%"
        objectFit="cover"
        objectPosition="top"
      />
    </UI.DeviceFrame>,
    caption,
  );

function directive(line: string, key: number): ReactNode {
  const sp = line.indexOf(" ");
  const cmd = sp < 0 ? line : line.slice(0, sp);
  const [a = "", b = "", c = "", d = ""] = (sp < 0 ? "" : line.slice(sp + 1))
    .split(" | ")
    .map((s) => s.trim());
  if (cmd === "@demo" && isScreen(a))
    return (
      <Fragment key={key}>{fig(<Phone screen={a} width="$qr" />, b)}</Fragment>
    );
  if (cmd === "@shot") return <Fragment key={key}>{shot(a, b, c)}</Fragment>;
  if (cmd === "@figure")
    return (
      <UI.Image
        key={key}
        src={a}
        alt={d}
        width="100%"
        maxWidth="$sheetWidth"
        aspectRatio={Number(b || 1) / Number(c || 1)}
        alignSelf="center"
        borderRadius="$card"
      />
    );
  return cmd === "@video" ? (
    <UI.VideoEmbed key={key} src={a} title={b} />
  ) : null;
}

function renderLines(lines: string[]): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim() ?? "";
    if (!line) continue;
    if (line === "@row") {
      const items: ReactNode[] = [];
      while (++i < lines.length && lines[i]?.trim() !== "@end") {
        const inner = lines[i]?.trim();
        if (inner) items.push(directive(inner, i));
      }
      nodes.push(
        <R
          key={i}
          flexWrap="wrap"
          justifyContent="center"
          alignItems="flex-start"
          gap="$xl"
        >
          {items.map((child, idx) => (
            <S
              key={idx}
              flex={1}
              flexBasis={size.qr}
              minWidth="$qr"
              maxWidth="$sheetWidth"
            >
              {child}
            </S>
          ))}
        </R>,
      );
    } else if (line.startsWith("@aside-")) {
      const [src = "", alt = "", caption = ""] = line
        .replace(/^@aside-\w+\s+/u, "")
        .split(" | ")
        .map((s) => s.trim());
      const inner: string[] = [];
      while (++i < lines.length && lines[i]?.trim() !== "@end")
        inner.push(lines[i] ?? "");
      nodes.push(
        <div key={i} className="prose-aside">
          <div
            className={`prose-aside-figure${line.startsWith("@aside-left") ? " is-left" : ""}`}
          >
            {shot(src, alt, caption)}
          </div>
          {renderLines(inner)}
        </div>,
      );
    } else if (line.startsWith("@")) nodes.push(directive(line, i));
    else if (line.startsWith("## ") || line.startsWith("### ")) {
      const h3 = line.startsWith("### ");
      nodes.push(
        <Heading
          key={i}
          level={h3 ? 3 : 2}
          variant={h3 ? "title" : "heading"}
          paddingTop={h3 ? "$sm" : "$lg"}
        >
          {line.slice(h3 ? 4 : 3)}
        </Heading>,
      );
    } else if (line.startsWith("- ")) {
      const items: ReactNode[] = [inlineNodes(line.slice(2))];
      while (lines[i + 1]?.trim().startsWith("- "))
        items.push(inlineNodes((lines[++i]?.trim() ?? "").slice(2)));
      nodes.push(<UI.BulletList key={i} items={items} />);
    } else
      nodes.push(
        <T key={i} variant="body">
          {inlineNodes(line)}
        </T>,
      );
  }
  return nodes;
}

export function ArticleBody({ body }: { body: string }) {
  return <>{renderLines(body.split("\n"))}</>;
}
