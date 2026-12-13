import * as UI from "@linky-fit/ui";
import { themes } from "@linky-fit/ui/tokens";
import { useState, type CSSProperties, type ReactNode } from "react";
import { useColorMode, useReveal } from "../sitePreferences";
import type { CtaMode, LandingCopy, Screen } from "./copy";
import { ScaledScreen } from "./demo/ScaledScreen";
import { DemoScreen } from "./demo/screens";

export interface Point {
  x: number;
  y: number;
}
const cta: Record<CtaMode, [UI.IconName, string]> = {
  "google-play": [
    "Play",
    "https://play.google.com/store/apps/details?id=fit.linky.app",
  ],
  web: ["Monitor", "https://app.linky.fit"],
  zapstore: ["Zap", "https://zapstore.dev/apps/fit.linky.app"],
};
const android = /android/i.test(navigator.userAgent);
const modes: [CtaMode, CtaMode[], CtaMode[]] = android
  ? ["google-play", ["zapstore"], ["web"]]
  : ["web", [], ["google-play", "zapstore"]];
const launchApp = (mode: CtaMode) =>
  mode === "google-play" && android
    ? window.location.assign(
        `intent://play.google.com/store/apps/details?id=fit.linky.app#Intent;scheme=https;package=com.android.vending;S.browser_fallback_url=${encodeURIComponent(cta.web[1])};end`,
      )
    : window.open(cta[mode][1], "_blank", "noopener,noreferrer");

export function AppLaunch({
  copy,
  centered = false,
}: {
  copy: Pick<LandingCopy, "ctaLabels" | "showAllLabel">;
  centered?: boolean;
}) {
  const [primary, secondary, others] = modes;
  const [showOthers, setShowOthers] = useState(false);
  const align = centered ? "center" : "flex-start";
  return (
    <UI.Stack gap="$lg" alignItems={align}>
      <UI.Row gap="$sm" flexWrap="wrap" justifyContent={align}>
        <UI.Button
          icon={cta[primary][0]}
          paddingHorizontal="$xxl"
          onPress={() => launchApp(primary)}
        >
          {copy.ctaLabels[primary]}
        </UI.Button>
        {[...secondary, ...(showOthers ? others : [])].map((mode) => (
          <UI.Button
            key={mode}
            variant="secondary"
            icon={cta[mode][0]}
            onPress={() => launchApp(mode)}
          >
            {copy.ctaLabels[mode]}
          </UI.Button>
        ))}
      </UI.Row>
      {showOthers ? null : (
        <UI.Pressable
          gap="$xs"
          paddingVertical="$xs"
          borderRadius="$sm"
          onPress={() => setShowOthers(true)}
        >
          <UI.Text
            variant="label"
            color="$colorMuted"
            hoverStyle={{ color: "$color" }}
          >
            {copy.showAllLabel}
          </UI.Text>
          <UI.Icon name="ChevronDown" size="sm" color="$colorMuted" />
        </UI.Pressable>
      )}
    </UI.Stack>
  );
}

export function Glow({
  size,
  top,
  left,
}: {
  size: string;
  top: string;
  left: string;
}) {
  const mode = useColorMode();
  return (
    <div
      aria-hidden
      className="landing-glow"
      style={{
        width: size,
        height: size,
        top,
        left,
        transform: "translate(-50%, -50%)",
        background: `radial-gradient(closest-side, ${themes[mode].accent}, transparent)`,
        opacity: mode === "dark" ? 0.32 : 0.22,
      }}
    />
  );
}

export function Pulse({
  from,
  to,
  delay,
  duration,
}: {
  from: Point;
  to: Point;
  delay: number;
  duration?: number;
}) {
  const { accent } = themes[useColorMode()];
  const style: CSSProperties & Record<`--${string}`, string> = {
    "--from-x": `${from.x}%`,
    "--from-y": `${from.y}%`,
    "--to-x": `${to.x}%`,
    "--to-y": `${to.y}%`,
    animationDelay: `${delay}s`,
    animationDuration: duration ? `${duration}s` : undefined,
    background: accent,
    boxShadow: `0 0 12px 2px ${accent}`,
  };
  return <div aria-hidden className="landing-pulse" style={style} />;
}

export const Phone = ({
  screen,
  ...props
}: Omit<UI.DeviceFrameProps, "children"> & { screen: Screen }) => (
  <UI.DeviceFrame {...props}>
    <ScaledScreen>
      <DemoScreen screen={screen} />
    </ScaledScreen>
  </UI.DeviceFrame>
);

export function Reveal({ children }: { children: ReactNode }) {
  const { ref, visible } = useReveal();
  return (
    <div ref={ref} className={`landing-reveal${visible ? " is-visible" : ""}`}>
      {children}
    </div>
  );
}
