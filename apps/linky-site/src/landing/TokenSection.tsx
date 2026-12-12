import * as UI from "@linky-fit/ui";
import {
  opacity,
  shadow,
  size,
  space,
  themes,
  zIndex,
} from "@linky-fit/ui/tokens";
import { Fragment, type ReactNode } from "react";
import { Heading } from "../SiteLayout";
import { useColorMode, useReveal } from "../sitePreferences";
import type { LandingCopy, TokenSectionCopy } from "./copy";
import { Glow, Phone, Pulse, Reveal, type Point } from "./parts";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const tokenLink =
  "https://linky.fit/cashu#cashuBo2Ftdmh0dHBzOi8vbWludC5saW5reS5maXRhdWNzYXRhdIGiYWlIAK0mjE0fWCZhcIWjYWEZEABhc3hANmMzYzA4MWRjOGMzNGU0";
const qrTile = size.qr + 2 * space.lg;
const apps =
  "Messenger:#0866FF,Signal:#3B45FD,WhatsApp:#25D366,Telegram:#26A5E4,iMessage:#34DA50"
    .split(",")
    .map((s) => s.split(":"));
const k = (p: Point) => `${p.x}-${p.y}`;

function Connectors({
  from,
  to,
  delay = 0,
}: {
  from: Point;
  to: Point[];
  delay?: number;
}) {
  const { borderColorHover } = themes[useColorMode()];
  const d = to.map((p) => `M${from.x} ${from.y}L${p.x} ${p.y}`).join("");
  return (
    <>
      <svg
        className="landing-network"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
      >
        <path
          d={d}
          stroke={borderColorHover}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {to.map((p, i) => (
        <Pulse
          key={k(p)}
          from={from}
          to={p}
          delay={delay + i * 0.8}
          duration={2.4}
        />
      ))}
      {[from, ...to].map((p) => (
        <div
          key={k(p)}
          aria-hidden
          className="landing-node"
          style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: zIndex.raised }}
        >
          <S
            width="$dot"
            height="$dot"
            borderRadius="$pill"
            backgroundColor="$accent"
          />
        </div>
      ))}
    </>
  );
}

export function TokenSection({ copy }: { copy: LandingCopy }) {
  const { wide } = UI.useMedia();
  const { ref, visible } = useReveal();
  const { accent } = themes[useColorMode()];
  const section = copy.tokenSection;
  const items: [keyof TokenSectionCopy, ReactNode, ReactNode?][] = [
    [
      "messenger",
      <UI.Card elevated padding="$md" gap="$sm" width="$qr">
        <UI.MessageBubble direction="outgoing">
          <T>5,000 sat for you!</T>
          <UI.LinkPreview
            site="linky.fit"
            title="5,000 sat"
            description="Cashu token, tap to receive"
            href={tokenLink}
          />
        </UI.MessageBubble>
        <UI.MessageBubble direction="incoming">Thank you!</UI.MessageBubble>
      </UI.Card>,
      <R gap="$sm">
        {apps.map(([name = "", backgroundColor = ""]) => (
          <S
            key={name}
            width="$iconXl"
            height="$iconXl"
            borderRadius="$control"
            style={{ backgroundColor }}
            alignItems="center"
            justifyContent="center"
          >
            <img
              src={`/brands/${name.toLowerCase()}.svg`}
              alt={name}
              width={size.iconLg}
              height={size.iconLg}
            />
          </S>
        ))}
      </R>,
    ],
    [
      "qrCode",
      <div className="landing-qr">
        <div style={{ zoom: size.column / qrTile, width: qrTile }}>
          <UI.QRCode value={tokenLink} accessibilityLabel="5,000 sat" />
        </div>
        <div
          className="landing-scan"
          style={{ background: accent, boxShadow: `0 0 12px 2px ${accent}` }}
        />
      </div>,
    ],
    [
      "nfcCard",
      <div className="landing-nfc">
        <S
          width="$qr"
          aspectRatio={1.586}
          padding="$lg"
          borderRadius="$card"
          backgroundColor="$qrBackground"
          boxShadow={shadow.floating}
          justifyContent="space-between"
        >
          <R justifyContent="space-between" alignItems="flex-start">
            <UI.BrandMark size="iconXl" />
            <S position="relative" gap="$none">
              {[0, 1].map((r) => (
                <div
                  key={r}
                  className="landing-ripple"
                  style={{ borderColor: accent, animationDelay: `${r}s` }}
                />
              ))}
              <UI.Icon name="Radio" size="lg" color="$qrForeground" />
            </S>
          </R>
          <R justifyContent="space-between" alignItems="flex-end">
            <T variant="title" color="$qrForeground">
              5,000 sat
            </T>
            <T variant="caption" color="$qrForeground" opacity={opacity.dimmed}>
              linky.fit
            </T>
          </R>
        </S>
      </div>,
    ],
  ];

  const Wrap = wide ? R : S;
  const renderItem = (
    [caption, mock, logos]: (typeof items)[number],
    i: number,
  ) => (
    <div
      className="landing-handoff-item"
      style={{ transitionDelay: `${200 + i * 300}ms` }}
    >
      <Wrap alignItems="center" gap={wide ? "$xl" : "$lg"}>
        <S
          width={wide ? "$qr" : undefined}
          gap="$none"
          alignItems={wide ? "flex-start" : undefined}
        >
          <div inert>{mock}</div>
        </S>
        <S
          flex={wide ? 1 : undefined}
          gap="$md"
          alignItems={wide ? "flex-start" : "center"}
        >
          <T
            variant="title"
            color="$colorStrong"
            textAlign={wide ? undefined : "center"}
          >
            {section[caption]}
          </T>
          {logos}
        </S>
      </Wrap>
    </div>
  );

  const phone = (
    <S position="relative" justifyContent="center" gap="$none">
      <Glow size="150%" top="50%" left="50%" />
      <div className="landing-handoff-item">
        <Phone screen="token-share" width={wide ? undefined : "$qr"} />
      </div>
    </S>
  );

  return (
    <S gap="$huge" paddingVertical="$huge">
      <Reveal>
        <S alignItems="center" gap="$lg">
          <Heading
            level={2}
            variant={wide ? "amount" : "display"}
            textAlign="center"
          >
            {section.title}
          </Heading>
          <T
            variant="title"
            fontWeight="$regular"
            color="$colorMuted"
            textAlign="center"
            maxWidth="$sheetWidth"
          >
            {section.description}
          </T>
        </S>
      </Reveal>
      <div
        ref={ref}
        className={`landing-handoff${visible ? " is-visible" : ""}`}
      >
        {wide ? (
          <R gap="$none" alignItems="stretch" justifyContent="center">
            {phone}
            <S width="$column" position="relative" gap="$none">
              <Connectors
                from={{ x: 0, y: 50 }}
                to={items.map((_, i) => ({
                  x: 100,
                  y: ((2 * i + 1) / (2 * items.length)) * 100,
                }))}
              />
            </S>
            <S width="$sheetWidth" gap="$none">
              {items.map((it, i) => (
                <R key={it[0]} flex={1} alignItems="center" gap="$none">
                  {renderItem(it, i)}
                </R>
              ))}
            </S>
          </R>
        ) : (
          <S alignItems="center" gap="$none">
            {phone}
            {items.map((it, i) => (
              <Fragment key={it[0]}>
                <S
                  width="100%"
                  height="$row"
                  marginTop={i ? "$xxl" : "$none"}
                  position="relative"
                  gap="$none"
                >
                  <Connectors
                    from={{ x: 50, y: 0 }}
                    to={[{ x: 50, y: 100 }]}
                    delay={i * 0.8}
                  />
                </S>
                {renderItem(it, i)}
              </Fragment>
            ))}
          </S>
        )}
      </div>
    </S>
  );
}
