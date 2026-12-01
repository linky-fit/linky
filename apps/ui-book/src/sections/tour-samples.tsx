import { useState } from "react";
import * as UI from "@linky-fit/ui";

function TourButton({
  name,
  children,
}: {
  readonly name: string;
  readonly children: string;
}) {
  return (
    <UI.Button variant="secondary" ref={UI.useTourTarget(name)}>
      {children}
    </UI.Button>
  );
}

function ScopeStatus() {
  const found = UI.useTourTargetRect("scoped") !== null;
  return (
    <UI.Text color="$colorMuted">
      {found ? "The tour finds the button." : "The tour finds nothing."}
    </UI.Text>
  );
}

const SAMPLE_STEPS = ["first", "second"] as const;

function SampleTourOverlay({
  step,
  setStep,
}: {
  readonly step: number;
  readonly setStep: (step: number | null) => void;
}) {
  const target = UI.useTourTargetRect(SAMPLE_STEPS[step - 1] ?? null);
  return (
    <UI.GuidedTour
      title={`Step ${step}`}
      description="The highlight follows the button the step names."
      step={step}
      total={2}
      target={target}
      adaptive
      back={{ label: "Back", onPress: () => setStep(1) }}
      next={{
        label: step === 2 ? "Finish" : "Next",
        onPress: () => setStep(step === 2 ? null : 2),
      }}
      skip={{ label: "Skip tour", onPress: () => setStep(null) }}
    />
  );
}

/** A two-step tour over two registered buttons. */
export function SampleTour() {
  const [step, setStep] = useState<number | null>(null);
  return (
    <UI.TourTargets>
      <UI.Stack>
        <UI.Button onPress={() => setStep(1)}>Open guided tour</UI.Button>
        <UI.Row flexWrap="wrap">
          <TourButton name="first">First target</TourButton>
          <TourButton name="second">Second target</TourButton>
        </UI.Row>
        {step === null ? null : (
          <SampleTourOverlay step={step} setStep={setStep} />
        )}
      </UI.Stack>
    </UI.TourTargets>
  );
}

/** A target registered only while its scope is active. */
export function SampleTourScope() {
  const [active, setActive] = useState(true);
  return (
    <UI.TourTargets>
      <UI.Stack>
        <UI.Row alignItems="center">
          <UI.Switch
            value={active}
            onValueChange={setActive}
            accessibilityLabel="Screen on top"
          />
          <UI.Text>Screen on top</UI.Text>
        </UI.Row>
        <UI.TourTargetScope active={active}>
          <TourButton name="scoped">Highlighted while on top</TourButton>
        </UI.TourTargetScope>
        <ScopeStatus />
      </UI.Stack>
    </UI.TourTargets>
  );
}
