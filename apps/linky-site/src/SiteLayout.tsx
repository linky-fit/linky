import * as UI from "@linky-fit/ui";
import "@linky-fit/ui/manrope.css";
import { themes } from "@linky-fit/ui/tokens";
import {
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import "./reset.css";
import * as P from "./sitePreferences";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const languages: readonly [P.SiteLocale, string][] = [
  ["cs", "Čeština"],
  ["de", "Deutsch"],
  ["en", "English"],
  ["sk", "Slovenčina"],
];
const copy: Record<P.SiteLocale, string> = {
  cs: "Jazyk|Blog|Sledujte nás|Ochrana soukromí|Stáhnout aplikaci|Vzhled|Automaticky|Světlý|Tmavý",
  en: "Language|Blog|Follow us|Privacy Policy|Download the app|Appearance|Automatic|Light|Dark",
  de: "Sprache|Blog|Folge uns|Datenschutz|App herunterladen|Darstellung|Automatisch|Hell|Dunkel",
  sk: "Jazyk|Blog|Sledujte nás|Ochrana súkromia|Stiahnuť aplikáciu|Vzhľad|Automaticky|Svetlý|Tmavý",
};
const colorModeIcons: Record<P.ColorModePreference, UI.IconName> = {
  auto: "Monitor",
  light: "Sun",
  dark: "Moon",
};
const dl = { render: <a href="/#download" />, role: "link" } as const;

export const Heading = ({
  level = 1,
  variant = "display",
  ...props
}: ComponentProps<typeof T> & { level?: 1 | 2 | 3 }) => (
  <T
    variant={variant}
    color="$colorStrong"
    role="heading"
    aria-level={level}
    {...props}
  />
);

export const PageCard = (props: ComponentProps<typeof UI.Card>) => (
  <UI.Card gap="$lg" padding="$xxl" $compact={{ padding: "$lg" }} {...props} />
);

export const PageHeader = ({
  eyebrow,
  title,
  subtitle,
  variant = "display",
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  variant?: ComponentProps<typeof T>["variant"];
}) => (
  <S gap="$sm">
    {eyebrow ? <T eyebrow>{eyebrow}</T> : null}
    <Heading variant={variant}>{title}</Heading>
    {subtitle ? <T color="$colorMuted">{subtitle}</T> : null}
  </S>
);

export function SiteRoot({ children }: { children: ReactNode }) {
  const mode = P.useColorMode();
  useLayoutEffect(() => {
    const { background, color } = themes[mode];
    Object.assign(document.documentElement.style, {
      colorScheme: mode,
      backgroundColor: background,
      color,
    });
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", background);
  }, [mode]);
  return <UI.UIProvider mode={mode}>{children}</UI.UIProvider>;
}

const wrap = {
  width: "100%",
  maxWidth: "$appWidth",
  alignSelf: "center",
  paddingHorizontal: "$xl",
} as const;

export function SiteLayout({
  locale,
  onLocaleChange,
  content,
  lang,
  children,
}: {
  locale: P.SiteLocale;
  onLocaleChange: (locale: P.SiteLocale) => void;
  content?: boolean | "article" | "sheet";
  lang?: string;
  children: ReactNode;
}) {
  const v = copy[locale].split("|");
  const [mode, pref] = [P.useColorMode(), P.useColorModePreference()];
  const { wide } = UI.useMedia();
  const [sheetOpen, setSheetOpen] = useState(false);
  const colorLabel = `${v[5]}: ${{ auto: v[6], light: v[7], dark: v[8] }[pref]}`;
  const nextPref =
    P.colorModePreferences[
      (P.colorModePreferences.indexOf(pref) + 1) % P.colorModePreferences.length
    ] ?? "auto";
  const body = content ? (
    <S
      {...(content === "article" ? { render: <article lang={lang} /> } : {})}
      width="100%"
      maxWidth={content === "sheet" ? "$sheetWidth" : "$contentWidth"}
      alignSelf="center"
      gap={content === "article" ? "$lg" : "$xxl"}
      paddingVertical={content === "sheet" ? "$huge" : "$xxl"}
    >
      {children}
    </S>
  ) : (
    children
  );

  return (
    <S flexGrow={1} gap="$none" backgroundColor="$background">
      <header
        className="site-header"
        style={{ backgroundColor: `${themes[mode].background}cc` }}
      >
        <R {...wrap} justifyContent="space-between" paddingVertical="$md">
          <R render={<a href="/" aria-label="Linky home" />} gap="$sm">
            <UI.BrandMark size="iconXl" />
            <T variant="title">Linky</T>
          </R>
          <R gap="$xs" alignItems="center">
            {wide ? (
              <UI.Button
                {...dl}
                size="sm"
                variant="accent"
                icon="Download"
                marginRight="$sm"
              >
                {v[4]}
              </UI.Button>
            ) : (
              <UI.IconButton
                {...dl}
                icon="Download"
                size="sm"
                variant="accent"
                accessibilityLabel={v[4] ?? ""}
                tooltip={v[4]}
              />
            )}
            <UI.IconButton
              icon="Languages"
              size="sm"
              accessibilityLabel={v[0] ?? ""}
              tooltip={v[0]}
              onPress={() => setSheetOpen(true)}
            />
            <UI.IconButton
              icon={colorModeIcons[pref]}
              size="sm"
              accessibilityLabel={colorLabel}
              tooltip={colorLabel}
              onPress={() => P.setColorModePreference(nextPref)}
            />
          </R>
        </R>
      </header>
      <S {...wrap} flexGrow={1} gap="$none">
        <S render="main" flexGrow={1} gap="$none">
          {body}
        </S>
        <R render="footer" gap="$lg" flexWrap="wrap" paddingVertical="$xl">
          {[
            ["/blog/", v[1]],
            ["/cashu/", "Cashu"],
            ["/follow-us/", v[2]],
            ["/privacy.html", v[3]],
          ].map(([href = "", label]) => (
            <T
              key={href}
              render={<a href={href} />}
              variant="label"
              color="$colorMuted"
              hoverStyle={{ color: "$color" }}
            >
              {label}
            </T>
          ))}
        </R>
      </S>
      <UI.Sheet open={sheetOpen} onOpenChange={setSheetOpen} title={v[0] ?? ""}>
        <S>
          {languages.map(([opt, label]) => (
            <UI.ListRow
              key={opt}
              title={label}
              selected={locale === opt}
              chevron={false}
              onPress={() => {
                onLocaleChange(opt);
                setSheetOpen(false);
              }}
            />
          ))}
        </S>
      </UI.Sheet>
    </S>
  );
}
