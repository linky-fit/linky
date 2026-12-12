import {
  Button,
  Card,
  Form,
  Icon,
  Image,
  Notice,
  Pill,
  Row,
  SegmentedControl,
  Stack,
  SubmitButton,
  Text,
  TextField,
  UIProvider,
  useMedia,
} from "@linky-fit/ui";
import { themes } from "@linky-fit/ui/tokens";
import { useState } from "react";
import type { ReactNode } from "react";
import { siteConfig } from "../config";
import { isEmail, isRecord } from "../contactMessage";
import { CREDITS, HERO_POINTS, STEPS, STORIES, WHY_POINTS } from "../copy";
import { DemoApp, DemoProvider, PhoneFrame, StoryScreen } from "../demo/Demo";
import { LocaleContext, useLocale, useSiteLocale, useT } from "../locale";

const BAR = {
  width: "100%",
  maxWidth: "$appWidth",
  alignSelf: "center",
  paddingHorizontal: "$xl",
} as const;
const FILL = { position: "absolute", inset: 0 } as const;
const GLOW = `radial-gradient(closest-side, ${themes.dark_fazole.accent}, transparent)`;
const col = (wide: boolean) =>
  wide ? ({ flex: 1, flexBasis: 0 } as const) : {};

const Glow = () => (
  <Stack
    aria-hidden
    {...FILL}
    pointerEvents="none"
    backgroundImage={GLOW}
    opacity={0.28}
    filter="blur(40px)"
  />
);
const Logo = (p: { size: number }) => (
  <Image
    src="/logo-tile.webp"
    alt=""
    aria-hidden
    width={p.size}
    height={p.size}
    borderRadius={Math.round(p.size * 0.28)}
  />
);
const StartBtn = (p: { label: string; lg?: boolean }) => (
  <Button
    render={<a href={siteConfig.webAppUrl} />}
    role="link"
    icon="Play"
    minHeight={p.lg ? "$controlLg" : undefined}
    paddingHorizontal={p.lg ? "$xxl" : undefined}
  >
    {p.label}
  </Button>
);
const ExtLink = (p: {
  href: string;
  v?: "label" | "caption";
  children: string;
}) => (
  <Text
    render={<a href={p.href} target="_blank" rel="noopener noreferrer" />}
    variant={p.v ?? "label"}
    color="$colorMuted"
    hoverStyle={{ color: "$colorStrong" }}
  >
    {p.children}
  </Text>
);

function SectionWrap(p: { id: string; title?: string; children: ReactNode }) {
  const { wide } = useMedia();
  const s = wide ? "$huge" : "$xxxl";
  return (
    <Stack render="section" id={p.id} gap={s} paddingVertical={s}>
      {p.title && (
        <Text
          variant="display"
          color="$colorStrong"
          role="heading"
          aria-level={2}
          maxWidth="$contentWidth"
        >
          {p.title}
        </Text>
      )}
      {p.children}
    </Stack>
  );
}

function SiteHeader() {
  const t = useT();
  const { locale, setLocale } = useLocale();
  return (
    <Stack
      render="header"
      position="sticky"
      top="$none"
      zIndex="$sticky"
      backgroundColor="$background"
    >
      <Row {...BAR} justifyContent="space-between" paddingVertical="$md">
        <Row render={<a href="#top" aria-label={t("navHome")} />} gap="$sm">
          <Logo size={36} />
          <Text variant="title" color="$colorStrong">
            Fazole
          </Text>
        </Row>
        <Row gap="$sm">
          <StartBtn label={t("openApp")} />
          <Button
            variant="ghost"
            icon="Languages"
            accessibilityLabel={t("language")}
            onPress={() => setLocale(locale === "cs" ? "en" : "cs")}
          >
            {locale === "cs" ? "EN" : "CS"}
          </Button>
        </Row>
      </Row>
    </Stack>
  );
}

function Hero() {
  const t = useT();
  const { wide } = useMedia();
  const Columns = wide ? Row : Stack;
  const tv = wide ? "headline" : "display";
  return (
    <Columns
      gap={wide ? "$huge" : "$xxxl"}
      alignItems="center"
      paddingTop={wide ? "$huge" : "$xxl"}
      paddingBottom="$huge"
    >
      <Stack {...col(wide)} width="100%" gap="$xxl">
        <Text variant={tv} color="$colorStrong" role="heading" aria-level={1}>
          {t("heroBefore")}
          <Text variant={tv} color="$accent">
            {t("heroAccent")}
          </Text>
        </Text>
        <Text
          variant="title"
          fontWeight="$regular"
          color="$colorMuted"
          maxWidth="$sheetWidth"
        >
          {t("heroSub")}
        </Text>
        <Row gap="$xl" flexWrap="wrap">
          {HERO_POINTS.map(([icon, key]) => (
            <Row key={key} gap="$xs">
              <Icon name={icon} size="sm" color="$colorMuted" />
              <Text variant="label" color="$colorMuted">
                {t(key)}
              </Text>
            </Row>
          ))}
        </Row>
        <Row>
          <StartBtn label={t("openApp")} lg />
        </Row>
      </Stack>
      <Stack
        {...col(wide)}
        width="100%"
        maxWidth={360}
        position="relative"
        alignItems="center"
        gap="$md"
      >
        <Glow />
        <Row alignItems="flex-end" gap="$xs" rotate="-4deg">
          <Text
            fontFamily="$handwriting"
            fontWeight="$semibold"
            fontSize={30}
            lineHeight={32}
            color="$accent"
          >
            {t("tryIt")}
          </Text>
          <Icon name="ArrowDownRight" size="lg" color="$accent" />
        </Row>
        <DemoApp accessibilityLabel={t("lblTerminal")} maxWidth={340} />
        <Row gap="$sm" flexWrap="wrap" justifyContent="center">
          <Pill
            label={t("stageBank")}
            leading={<Icon name="Landmark" size="sm" color="$accentText" />}
          />
          <Pill
            label="Bitcoin"
            leading={<Icon name="Bitcoin" size="sm" color="$accentText" />}
          />
        </Row>
      </Stack>
    </Columns>
  );
}

function Stories() {
  const t = useT();
  const { wide } = useMedia();
  const Columns = wide ? Row : Stack;
  return (
    <SectionWrap id="na-miru" title={t("storiesTitle")}>
      <Columns gap="$lg" alignItems="stretch">
        {STORIES.map(([role, quote, image, alt]) => (
          <Card
            key={role}
            {...col(wide)}
            padding="$none"
            gap="$none"
            overflow="hidden"
          >
            <Image
              src={image}
              alt={t(alt)}
              width="100%"
              aspectRatio={4 / 3}
              objectFit="cover"
            />
            <Stack padding="$xl" gap="$sm">
              <Text eyebrow>{t(role)}</Text>
              <Text
                variant="title"
                color="$colorStrong"
              >{`„${t(quote)}“`}</Text>
            </Stack>
          </Card>
        ))}
      </Columns>
    </SectionWrap>
  );
}

function Steps() {
  const t = useT();
  const { wide } = useMedia();
  const Columns = wide ? Row : Stack;
  return (
    <SectionWrap id="jak-to-funguje" title={t("stepsTitle")}>
      <Columns gap="$xxl" alignItems="stretch">
        {STEPS.map(([title, body, screen, label], i) => (
          <Stack key={screen} {...col(wide)} gap="$xl">
            <Stack gap="$sm">
              <Text variant="label" mono color="$accent">{`0${i + 1}`}</Text>
              <Text
                variant="heading"
                color="$colorStrong"
                role="heading"
                aria-level={3}
              >
                {t(title)}
              </Text>
              <Text color="$colorMuted">{t(body)}</Text>
            </Stack>
            <PhoneFrame accessibilityLabel={t(label)} maxWidth={300}>
              <Stack
                {...{ inert: true }}
                aria-hidden
                {...FILL}
                pointerEvents="none"
              >
                <StoryScreen screen={screen} />
              </Stack>
            </PhoneFrame>
          </Stack>
        ))}
      </Columns>
    </SectionWrap>
  );
}

function Why() {
  const t = useT();
  const { wide } = useMedia();
  return (
    <SectionWrap id="proc" title={t("whyTitle")}>
      <Row flexWrap="wrap" gap={wide ? "$lg" : "$md"} alignItems="stretch">
        {WHY_POINTS.map(([icon, title, body]) => (
          <Card
            key={title}
            flexBasis={wide ? "48%" : "100%"}
            flexGrow={1}
            gap="$lg"
            padding="$xxl"
          >
            <Stack
              width="$avatar"
              height="$avatar"
              alignItems="center"
              justifyContent="center"
              borderRadius="$control"
              backgroundColor="$accentSoft"
            >
              <Icon name={icon} color="$accentText" />
            </Stack>
            <Stack flexShrink={1} gap="$xxs">
              <Text variant="title" color="$colorStrong">
                {t(title)}
              </Text>
              <Text color="$colorMuted">{t(body)}</Text>
            </Stack>
          </Card>
        ))}
      </Row>
    </SectionWrap>
  );
}

function Closing() {
  const t = useT();
  const { wide } = useMedia();
  return (
    <Stack render="section" paddingVertical="$huge">
      <Card
        position="relative"
        overflow="hidden"
        alignItems="center"
        gap="$xxl"
        paddingVertical="$huge"
        paddingHorizontal="$xxl"
        borderRadius="$sheet"
      >
        <Glow />
        <Logo size={96} />
        <Stack gap="$md" alignItems="center" maxWidth="$contentWidth">
          <Text
            variant={wide ? "amount" : "display"}
            color="$colorStrong"
            textAlign="center"
            role="heading"
            aria-level={2}
          >
            {t("closingTitle")}
          </Text>
          <Text
            variant="title"
            fontWeight="$regular"
            color="$colorMuted"
            textAlign="center"
          >
            {t("closingBody")}
          </Text>
        </Stack>
        <StartBtn label={t("openApp")} lg />
      </Card>
    </Stack>
  );
}

const EMPTY_FORM = { contact: "", message: "", website: "" };

function Contact() {
  const t = useT();
  const { wide } = useMedia();
  const Columns = wide ? Row : Stack;
  const [channel, setChannel] = useState<"email" | "phone">("email");
  const [f, setF] = useState(EMPTY_FORM);
  const [error, setError] = useState<string>();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">(
    "idle",
  );
  const isMail = channel === "email";
  const lbl = t(isMail ? "emailLabel" : "phoneLabel");
  const set = (k: keyof typeof EMPTY_FORM) => (v: string) =>
    setF((s) => ({ ...s, [k]: v }));

  const submit = async () => {
    const val = f.contact.trim();
    if (isMail ? !isEmail(val) : val.length < 3)
      return setError(t(isMail ? "emailInvalid" : "phoneInvalid"));
    setError(undefined);
    setState("sending");
    const ok = await fetch(siteConfig.contactUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        [channel]: val,
        ...(f.message.trim() ? { message: f.message.trim() } : {}),
        ...(f.website.trim() ? { website: f.website.trim() } : {}),
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: unknown) => isRecord(b) && b.status === "OK")
      .catch(() => false);
    setState(ok ? "sent" : "failed");
    if (ok) setF(EMPTY_FORM);
  };

  return (
    <SectionWrap id="kontakt">
      <Columns gap={wide ? "$huge" : "$xxl"} alignItems="flex-start">
        <Stack {...col(wide)}>
          <Text
            variant="heading"
            color="$colorStrong"
            role="heading"
            aria-level={2}
          >
            {t("contactTitle")}
          </Text>
          <Text color="$colorMuted">{t("contactBody")}</Text>
        </Stack>
        <Stack {...col(wide)} width="100%" maxWidth="$sheetWidth">
          {state === "sent" ? (
            <Notice
              tone="accent"
              icon="Check"
              title={t("sentTitle")}
              description={t("sentBody")}
            />
          ) : (
            <Form onSubmit={() => void submit()} gap="$lg">
              <SegmentedControl
                accessibilityLabel={t("contactChannel")}
                value={channel}
                onValueChange={(next) => {
                  setChannel(next);
                  setF((s) => ({ ...s, contact: "" }));
                  setError(undefined);
                }}
                options={[
                  { value: "email", label: t("email") },
                  { value: "phone", label: t("phone") },
                ]}
              />
              <TextField
                label={lbl}
                hideLabel
                placeholder={lbl}
                value={f.contact}
                onChangeText={set("contact")}
                inputMode={isMail ? "email" : "tel"}
                autoComplete={isMail ? "email" : "tel"}
                autoCapitalize="none"
                error={error}
              />
              <TextField
                label={t("message")}
                hideLabel
                placeholder={t("messagePh")}
                value={f.message}
                onChangeText={set("message")}
                multiline
              />
              <Stack display="none" aria-hidden>
                <TextField
                  label="Website"
                  hideLabel
                  value={f.website}
                  onChangeText={set("website")}
                  autoComplete="off"
                />
              </Stack>
              {state === "failed" && (
                <Notice tone="danger" title={t("contactFailed")} />
              )}
              <Row justifyContent="space-between" flexWrap="wrap" gap="$md">
                <Text variant="caption" color="$colorMuted" flexShrink={1}>
                  {t("privacy")}
                </Text>
                <SubmitButton
                  variant="secondary"
                  icon="Send"
                  loading={state === "sending"}
                >
                  {t("contactSubmit")}
                </SubmitButton>
              </Row>
            </Form>
          )}
        </Stack>
      </Columns>
    </SectionWrap>
  );
}

function SiteFooter() {
  const t = useT();
  return (
    <Stack render="footer" gap="$none" backgroundColor="$surface">
      <Row
        {...BAR}
        justifyContent="space-between"
        flexWrap="wrap"
        gap="$lg"
        paddingVertical="$xxl"
      >
        <Row gap="$md" flexShrink={1}>
          <Logo size={32} />
          <Stack gap="$none" flexShrink={1}>
            <Text variant="title" color="$colorStrong">
              Fazole
            </Text>
            <Text variant="label" color="$colorMuted" flexShrink={1}>
              {t("tagline")}
            </Text>
          </Stack>
        </Row>
        <Row gap="$xl">
          <ExtLink href={siteConfig.linkyUrl}>Linky</ExtLink>
          <ExtLink href={siteConfig.githubUrl}>GitHub</ExtLink>
        </Row>
      </Row>
      <Row {...BAR} flexWrap="wrap" gap="$xs" paddingBottom="$xl">
        <Text variant="caption" color="$colorMuted">{`${t("photos")}:`}</Text>
        {CREDITS.map(([author, license, url], i) => (
          <ExtLink
            key={url}
            href={url}
            v="caption"
          >{`${author} (${license})${i < CREDITS.length - 1 ? "," : ""}`}</ExtLink>
        ))}
      </Row>
    </Stack>
  );
}

export function App() {
  const [locale, setLocale] = useSiteLocale();
  return (
    <UIProvider mode="dark" brand="fazole">
      <LocaleContext value={{ locale, setLocale }}>
        <DemoProvider>
          <Stack
            id="top"
            flexGrow={1}
            gap="$none"
            backgroundColor="$background"
          >
            <SiteHeader />
            <Stack render="main" {...BAR} gap="$none">
              <Hero />
              <Stories />
              <Steps />
              <Why />
              <Closing />
              <Contact />
            </Stack>
            <SiteFooter />
          </Stack>
        </DemoProvider>
      </LocaleContext>
    </UIProvider>
  );
}
