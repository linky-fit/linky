import * as UI from "@linky-fit/ui";
import { Heading, SiteLayout } from "./SiteLayout";
import { copy } from "./landing/copy";
import { FeatureStory } from "./landing/FeatureStory";
import { Hero } from "./landing/Hero";
import "./landing/landing.css";
import { AppLaunch, Glow, Reveal } from "./landing/parts";
import { TokenSection } from "./landing/TokenSection";
import { useSiteLocale } from "./sitePreferences";

const [S, R] = [UI.Stack, UI.Row];
const notNeeded: UI.IconName[] = ["PhoneOff", "MailOff", "IdCardOff"];

export default function App() {
  const [locale, setLocale] = useSiteLocale();
  const c = copy[locale];
  const { wide } = UI.useMedia();
  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale}>
      <S gap="$huge">
        <Hero copy={c} />
        <FeatureStory copy={c} />
        <TokenSection copy={c} />
        <Reveal>
          <S alignItems="center" gap="$xl" paddingVertical="$xxxl">
            <R gap="$xxl" role="img" aria-label={c.closingImageAlt}>
              {notNeeded.map((icon) => (
                <UI.Icon key={icon} name={icon} size="lg" color="$accent" />
              ))}
            </R>
            <Heading
              level={2}
              variant={wide ? "display" : "heading"}
              textAlign="center"
              maxWidth="$contentWidth"
            >
              {c.closingSectionDescription}
            </Heading>
          </S>
        </Reveal>
        <S id="download" marginBottom="$huge">
          <Reveal>
            <S
              position="relative"
              alignItems="center"
              gap="$xxxl"
              paddingVertical="$huge"
            >
              <Glow size="40%" top="30%" left="50%" />
              <UI.BrandMark size="hero" />
              <Heading
                level={2}
                variant={wide ? "amount" : "display"}
                textAlign="center"
              >
                {c.getAppTitle}
              </Heading>
              <AppLaunch copy={c} centered />
            </S>
          </Reveal>
        </S>
      </S>
    </SiteLayout>
  );
}
