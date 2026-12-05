import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  analyzeSlip39Words,
  emptySlip39Words,
  fillSlip39Words,
  SLIP39_WORD_COUNT,
  slip39WordsToInput,
} from "@linky-fit/linky-core/utils/slip39Input";
import { Button, Chip, Row, Stack, Text, TextField } from "@linky-fit/ui";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { formatTemplate } from "../../src/onboarding/formatTemplate";
import {
  OnboardingStep,
  StepHeading,
} from "../../src/onboarding/OnboardingChrome";
import {
  useOnboarding,
  type RestoreResult,
} from "../../src/onboarding/onboarding";

const WORD_INDEXES = Array.from({ length: SLIP39_WORD_COUNT }, (_, i) => i);

export default function Restore() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, restore } = useOnboarding();
  const [words, setWords] = useState<readonly string[]>(emptySlip39Words);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const inputs = useRef<Array<ComponentRef<typeof TextField> | null>>([]);
  const analysis = analyzeSlip39Words(words, activeIndex);

  const failureMessages: Record<Exclude<RestoreResult, "restored">, string> = {
    empty: t("pasteEmpty"),
    invalid: t("onboardingInvalidSeed"),
    failed: t("restoreFailed"),
    secretsUnavailable: `${t("secretsUnavailableTitle")}. ${t("secretsUnavailableBody")}`,
  };

  const submit = async (backup: string) => {
    setError(null);
    const result = await restore(backup);
    if (result !== "restored") setError(failureMessages[result]);
  };

  // Typed, pasted or autofilled text fans out from the slot; a complete backup submits itself.
  const write = (index: number, value: string) => {
    const fill = fillSlip39Words(words, index, value);
    setWords(fill.words);
    setError(fill.overflow > 0 ? t("onboardingReturnTooManyWords") : null);
    const typedSeveral = value.trim().includes(" ");
    if (
      typedSeveral &&
      fill.overflow === 0 &&
      analyzeSlip39Words(fill.words, null).isComplete
    ) {
      void submit(slip39WordsToInput(fill.words));
      return;
    }
    const next = inputs.current[fill.nextIndex];
    if (fill.nextIndex !== index && next && "focus" in next) next.focus();
  };

  const pasteFromClipboard = async () => {
    const text = (await Clipboard.getStringAsync().catch(() => null))?.trim();
    if (text === undefined) setError(t("pasteNotAvailable"));
    else if (!text) setError(t("pasteEmpty"));
    else write(0, text);
  };

  const invalidWords = analysis.invalidIndexes.map(
    (index) => words[index] ?? "",
  );
  const helper =
    error ??
    (invalidWords.length > 0
      ? formatTemplate(t("onboardingReturnUnknownWords"), {
          words: invalidWords.slice(0, 3).join(", "),
        })
      : formatTemplate(t("onboardingReturnWordCount"), {
          count: String(analysis.filledCount),
          total: String(SLIP39_WORD_COUNT),
        }));

  return (
    <OnboardingStep
      onBack={() => router.back()}
      busy={busy}
      actions={
        <Button
          loading={busy}
          disabled={busy || !analysis.isComplete}
          onPress={() => void submit(slip39WordsToInput(words))}
        >
          {t("onboardingReturnConfirm")}
        </Button>
      }
    >
      <StepHeading
        title={t("onboardingReturnTitle")}
        hint={t("onboardingReturnIntro")}
      />
      <Stack gap="$sm">
        <Button
          variant="secondary"
          icon="ClipboardPaste"
          onPress={() => void pasteFromClipboard()}
          disabled={busy}
        >
          {t("onboardingReturnPasteButton")}
        </Button>
        <Text variant="caption" color="$colorMuted" textAlign="center">
          {t("onboardingReturnManualHint")}
        </Text>
      </Stack>
      <Stack gap="$sm">
        <Row flexWrap="wrap" gap="$sm">
          {WORD_INDEXES.map((index) => (
            <Stack key={index} flexBasis="40%" flexGrow={1}>
              <TextField
                ref={(element) => {
                  inputs.current[index] = element;
                }}
                label={formatTemplate(t("onboardingReturnWord"), {
                  index: String(index + 1),
                })}
                hideLabel
                value={words[index] ?? ""}
                onChangeText={(value) => write(index, value)}
                // Kept after blur, so a tapped suggestion still knows its slot.
                onFocus={() => setActiveIndex(index)}
                invalid={analysis.invalidIndexes.includes(index)}
                trailing={String(index + 1)}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                // The first slot takes the whole phrase a password manager saved and fans it out.
                {...(index === 0
                  ? { autoComplete: "current-password", name: "password" }
                  : { autoComplete: "off" })}
              />
            </Stack>
          ))}
        </Row>
        <Text
          variant="caption"
          color={
            error
              ? "$dangerText"
              : invalidWords.length > 0
                ? "$warningText"
                : "$colorMuted"
          }
          role={error ? "status" : undefined}
        >
          {helper}
        </Text>
        <Text variant="caption" color="$colorMuted">
          {t("onboardingReturnAcademicHint")}
        </Text>
        {analysis.suggestions.length > 0 ? (
          <Row
            flexWrap="wrap"
            gap="$sm"
            aria-label={t("onboardingReturnSuggestions")}
          >
            {analysis.suggestions.map((word) => (
              <Chip
                key={word}
                label={word}
                onPress={() => {
                  if (activeIndex !== null) write(activeIndex, `${word} `);
                }}
                disabled={busy}
              />
            ))}
          </Row>
        ) : null}
      </Stack>
    </OnboardingStep>
  );
}
