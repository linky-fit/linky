import * as UI from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import { Heading } from "../SiteLayout";
import type { Feature, LandingCopy } from "./copy";
import { ScaledScreen } from "./demo/ScaledScreen";
import { DemoScreen } from "./demo/screens";
import { Glow, Phone, Reveal } from "./parts";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];

const FeatureText = ({
  feature,
  index,
}: {
  feature: Feature;
  index: number;
}) => (
  <S gap="$lg" maxWidth="$sheetWidth">
    <T variant="label" mono color="$accent">
      {String(index + 1).padStart(2, "0")}
    </T>
    <Heading level={3} variant="amount">
      {feature.title}
    </Heading>
    <T variant="title" fontWeight="$regular" color="$colorMuted">
      {feature.description}
    </T>
  </S>
);

export function FeatureStory({ copy }: { copy: LandingCopy }) {
  const { wide } = UI.useMedia();
  const steps = useRef<(HTMLDivElement | null)[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!wide) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting)
            setActive(
              steps.current.indexOf(
                e.target instanceof HTMLDivElement ? e.target : null,
              ),
            );
      },
      { rootMargin: "-50% 0px -50% 0px" },
    );
    for (const s of steps.current) if (s) obs.observe(s);
    return () => obs.disconnect();
  }, [wide, copy.features.length]);

  return (
    <S gap={wide ? "$none" : "$huge"} paddingVertical="$huge">
      <Reveal>
        <Heading level={2} variant={wide ? "headline" : "amount"}>
          {copy.featuresTitle}
        </Heading>
      </Reveal>
      {wide ? (
        <R alignItems="flex-start" gap="$huge">
          <S flex={1} gap="$none">
            {copy.features.map((f, i) => (
              <div
                key={f.screen}
                ref={(el) => {
                  steps.current[i] = el;
                }}
                className={`landing-step${i === active ? " is-active" : ""}`}
              >
                <FeatureText feature={f} index={i} />
              </div>
            ))}
          </S>
          <S flex={1} alignSelf="stretch" gap="$none">
            <div className="landing-sticky">
              <R justifyContent="center" position="relative" gap="$xxl">
                <Glow size="140%" top="50%" left="50%" />
                <UI.DeviceFrame width="$device">
                  <ScaledScreen>
                    {copy.features.map((f, i) => (
                      <div
                        key={f.screen}
                        className={`landing-screen${i === active ? " is-active" : ""}`}
                      >
                        <DemoScreen screen={f.screen} active={i === active} />
                      </div>
                    ))}
                  </ScaledScreen>
                </UI.DeviceFrame>
                <S gap="$sm" aria-hidden>
                  {copy.features.map((f, i) => (
                    <S
                      key={f.screen}
                      width="$track"
                      height={i === active ? "$avatar" : "$iconSm"}
                      borderRadius="$pill"
                      backgroundColor={
                        i === active ? "$accent" : "$neutralSoft"
                      }
                      transition="slow"
                    />
                  ))}
                </S>
              </R>
            </div>
          </S>
        </R>
      ) : (
        <S gap="$huge">
          {copy.features.map((f, i) => (
            <Reveal key={f.screen}>
              <S gap="$xxxl">
                <FeatureText feature={f} index={i} />
                <S alignItems="center" position="relative" gap="$none">
                  <Glow size="120%" top="50%" left="50%" />
                  <Phone screen={f.screen} width="$qr" />
                </S>
              </S>
            </Reveal>
          ))}
        </S>
      )}
    </S>
  );
}
