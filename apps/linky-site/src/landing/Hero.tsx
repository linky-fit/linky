import * as UI from "@linky-fit/ui";
import { themes } from "@linky-fit/ui/tokens";
import { Heading } from "../SiteLayout";
import { useColorMode } from "../sitePreferences";
import type { LandingCopy } from "./copy";
import { avatarUri, type Person } from "./demo/people";
import { AppLaunch, Glow, Phone, Pulse } from "./parts";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const hub = { x: 62, y: 46 };
const nodes: readonly [Person, number, number, UI.Tone?][] = [
  ["Mia Novak", 4, 10, "accent"],
  ["Alex Rivers", 46, -4],
  ["Tomas Berg", 98, 4],
  ["Lena Fox", 104, 40, "accent"],
  ["Sam Ortiz", 96, 88],
  ["Eva Lind", 52, 102],
  ["Jan Kral", 2, 92, "accent"],
  ["Mom", -6, 50],
];
const pulses = [0, 3, 6, 2, 4];

export function Hero({ copy }: { copy: LandingCopy }) {
  const { wide } = UI.useMedia();
  const { borderColorHover: stroke } = themes[useColorMode()];
  const [before = "", after = ""] = copy.title.split(copy.titleAccent);
  const variant = wide ? "headline" : "amount";
  const Columns = wide ? R : S;
  const lineProps = {
    stroke,
    strokeWidth: 1,
    vectorEffect: "non-scaling-stroke",
  } as const;
  return (
    <Columns
      gap="$huge"
      alignItems="center"
      paddingTop={wide ? "$huge" : "$xxl"}
      paddingBottom="$huge"
    >
      <S flex={wide ? 1 : undefined} gap="$xxl">
        <Heading className="landing-rise" variant={variant}>
          {before}
          <T variant={variant} color="$accent">
            {copy.titleAccent}
          </T>
          {after}
        </Heading>
        <T
          className="landing-rise landing-delay-1"
          variant="title"
          fontWeight="$regular"
          color="$colorMuted"
          maxWidth="$sheetWidth"
        >
          {copy.subtitle}
        </T>
        <S className="landing-rise landing-delay-2">
          <AppLaunch copy={copy} />
        </S>
      </S>
      <S
        flex={wide ? 1 : undefined}
        width="100%"
        className="landing-rise landing-delay-3"
        paddingVertical={wide ? "$none" : "$xxl"}
      >
        <S
          position="relative"
          width="100%"
          maxWidth={wide ? "$sheetWidth" : "$device"}
          aspectRatio={wide ? 0.78 : 0.82}
          alignSelf="center"
          gap="$none"
        >
          <Glow size="110%" top="50%" left="58%" />
          <svg
            className="landing-network"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            <path
              d={nodes
                .map(([, x, y]) => `M${x} ${y}L${hub.x} ${hub.y}`)
                .join("")}
              {...lineProps}
            />
            <path
              d={`${nodes.map(([, x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("")}Z`}
              fill="none"
              strokeDasharray="2 6"
              {...lineProps}
            />
          </svg>
          {pulses.map((idx, order) => {
            const n = nodes[idx];
            return n ? (
              <Pulse
                key={n[0]}
                from={{ x: n[1], y: n[2] }}
                to={hub}
                delay={order * 0.7}
              />
            ) : null;
          })}
          {nodes.map(([name, x, y, indicator]) => (
            <div
              key={name}
              aria-hidden
              className="landing-node"
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <UI.Avatar
                name={name}
                uri={avatarUri(name)}
                size="sm"
                indicator={indicator}
              />
            </div>
          ))}
          <div
            className="landing-tilt-back"
            style={{
              position: "absolute",
              left: "-2%",
              top: "16%",
              opacity: 0.75,
            }}
          >
            <Phone screen="wallet" width={wide ? "$qr" : "$column"} />
          </div>
          <div
            className="landing-tilt"
            style={{ position: "absolute", right: "4%", top: "2%" }}
          >
            <Phone screen="contacts" width={wide ? "$device" : "$qr"} />
          </div>
        </S>
      </S>
    </Columns>
  );
}
