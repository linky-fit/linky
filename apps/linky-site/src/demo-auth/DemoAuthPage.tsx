import * as LA from "@linky-fit/linkauth/client";
import * as UI from "@linky-fit/ui";
import { Option, Schema } from "effect";
import { nip19 } from "nostr-tools";
import { useCallback, useEffect, useState } from "react";
import recommendedRelays from "../../public/recommended-relays.json";
import { PageCard, PageHeader, SiteLayout } from "../SiteLayout";
import { useCopied, useSiteLocale } from "../sitePreferences";

const [S, T, B] = [UI.Stack, UI.Text, UI.Button];
const signerAppUrl = import.meta.env.VITE_LINKY_APP_URL || undefined;
const callbackUrl = `${location.origin}/demo/auth/`;
const docsUrl =
  "https://github.com/linky-fit/linky/tree/main/packages/linkauth/docs";
const cfgRelays = (import.meta.env.VITE_NOSTR_RELAYS ?? "")
  .split(",")
  .map((u: string) => u.trim())
  .filter(Boolean);
const [r0 = "", ...rRest] = cfgRelays.length
  ? cfgRelays
  : recommendedRelays.nostr;
const relays: [string, ...string[]] = [r0, ...rRest];

const Challenge = Schema.fromJsonString(
  Schema.Struct({ nonce: Schema.String }),
);
const Verified = Schema.fromJsonString(
  Schema.Struct({ pubkey: Schema.String }),
);
const PubkeyHex = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const [pubkeyKey, loginChannel] = [
  "linky.demo_auth.pubkey",
  "linky.demo_auth.login",
];
const failureCopy = {
  denied: { title: "Login denied", description: "You declined in Linky." },
  timeout: {
    title: "Nobody answered",
    description: "No signer approved the login in time.",
  },
  error: {
    title: "Login failed",
    description: "The login could not be verified. Nothing was changed.",
  },
} as const;
const howItWorks = [
  "This page asks its server for a one-time nonce. Linky signs one event bound to this site and that nonce, and the server verifies it. The site learns only your public key: no email, no other signature, and nothing that works anywhere else.",
  'This is a demo. It keeps no server session: your key stays in this tab\'s session storage until you log out. It keeps the nonce in a cookie, so finishing the login in a browser with different cookies, such as an installed home-screen app, fails with "Login failed" and you try again. A real site keeps the nonce in its own session store.',
  "Linky trusts this site because it publishes a verified domain document at /.well-known/linkauth.json: its name, the key QR logins are delivered to, and the one page a same-device login may return to. A QR login is not tied to the browser that shows it, so a malicious page could show you a code from a real attempt. Approve only logins you started here yourself.",
];

class DemoNotConfiguredError extends Error {}
type AuthState =
  | {
      status:
        | "starting"
        | "verifying"
        | "notConfigured"
        | "denied"
        | "timeout"
        | "error";
    }
  | {
      status: "waiting";
      nonce: string;
      uri: string | null;
      connectOtherSigner: () => void;
    }
  | { status: "loggedIn"; pubkey: string };

const loadPubkey = () =>
  Option.getOrNull(
    Schema.decodeUnknownOption(PubkeyHex)(sessionStorage.getItem(pubkeyKey)),
  );
const persistLogin = (pubkey: string, broadcast = true) => {
  sessionStorage.setItem(pubkeyKey, pubkey);
  if (!broadcast) return;
  const ch = new BroadcastChannel(loginChannel);
  ch.postMessage(pubkey);
  ch.close();
};
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
const verify = async (assertion: LA.LinkauthAssertion): Promise<AuthState> => {
  const res = await fetch("/api/demo-auth/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assertion }),
  }).catch(() => null);
  if (!res?.ok) return { status: "error" };
  const { pubkey } = Schema.decodeUnknownSync(Verified)(await res.text());
  persistLogin(pubkey);
  return { status: "loggedIn", pubkey };
};

const returnedLogin = ((): Promise<AuthState> | null => {
  const cb = LA.readCallback(location.hash);
  if (cb === null) return null;
  LA.clearCallback();
  return "assertion" in cb
    ? verify(cb.assertion)
    : Promise.resolve({ status: cb.error === "denied" ? "denied" : "error" });
})();

function CopyBtn({ value, testID }: { value: string; testID: string }) {
  const [copied, copy] = useCopied();
  return (
    <B
      testID={testID}
      variant="secondary"
      size="sm"
      onPress={() => copy(value)}
    >
      {copied ? "Copied" : "Copy link"}
    </B>
  );
}

export default function DemoAuthPage() {
  const [locale, setLocale] = useSiteLocale();
  const [nightly, setNightly] = useState(true);
  const [otherOpen, setOtherOpen] = useState(false);
  const [state, setState] = useState<AuthState>(() => {
    const pubkey = loadPubkey();
    return pubkey
      ? { status: "loggedIn", pubkey }
      : { status: returnedLogin ? "verifying" : "starting" };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (loadPubkey()) return;
    const [mounted, channels] = [new AbortController(), new AbortController()];
    const settle = (next: AuthState) => {
      if (!mounted.signal.aborted) setState(next);
    };
    const win = () =>
      channels.signal.aborted ? false : (channels.abort(), true);
    const ch = new BroadcastChannel(loginChannel);
    ch.onmessage = ({ data }: MessageEvent<unknown>) => {
      const pk = Option.getOrNull(Schema.decodeUnknownOption(PubkeyHex)(data));
      if (pk && win()) {
        persistLogin(pk, false);
        settle({ status: "loggedIn", pubkey: pk });
      }
    };
    const cleanup = () => {
      ch.close();
      mounted.abort();
      channels.abort();
    };
    if (attempt === 0 && returnedLogin) {
      returnedLogin.then(settle);
      return cleanup;
    }

    const start = async () => {
      const res = await fetch("/api/demo-auth/challenge", {
        signal: channels.signal,
      });
      if (res.status === 503) throw new DemoNotConfiguredError();
      if (!res.ok) throw new Error(`Challenge failed: ${res.status}`);
      const { nonce } = Schema.decodeUnknownSync(Challenge)(await res.text());
      let connected = false;
      const waiting = (uri: string | null): AuthState => ({
        status: "waiting",
        nonce,
        uri,
        connectOtherSigner,
      });
      const connectOtherSigner = () => {
        if (connected || channels.signal.aborted) return;
        connected = true;
        const login = LA.connectNip46({
          audience: location.origin,
          nonce,
          name: "Linky login demo",
          relays,
          signal: channels.signal,
        });
        login.ready.then(
          () => !channels.signal.aborted && settle(waiting(login.uri)),
          () => undefined,
        );
        login.assertion.then(
          async (a) => {
            if (win()) {
              settle({ status: "verifying" });
              settle(await verify(a));
            }
          },
          (e: unknown) => {
            if (e instanceof LA.LinkauthError && e.code === "refused" && win())
              settle({ status: "error" });
          },
        );
      };
      settle(waiting(null));
      for (
        const end = Date.now() + 290_000;
        !channels.signal.aborted && Date.now() < end;
      ) {
        const poll = await fetch("/api/demo-auth/receive", {
          method: "POST",
          signal: channels.signal,
        }).catch((e: unknown) => {
          if (channels.signal.aborted) throw e;
          return null;
        });
        if (poll?.status === 200) {
          const { pubkey } = Schema.decodeUnknownSync(Verified)(
            await poll.text(),
          );
          if (!win()) return;
          persistLogin(pubkey);
          return settle({ status: "loggedIn", pubkey });
        }
        if (poll?.status === 401) {
          await wait(1000, channels.signal);
          if (win()) settle({ status: "error" });
          return;
        }
        await wait(2000, channels.signal);
      }
      if (win()) settle({ status: "timeout" });
    };
    start().catch((e: unknown) => {
      if (!channels.signal.aborted)
        settle({
          status:
            e instanceof DemoNotConfiguredError ? "notConfigured" : "error",
        });
    });
    return cleanup;
  }, [attempt]);

  const retry = useCallback(() => {
    setState({ status: "starting" });
    setAttempt((n) => n + 1);
  }, []);
  const logOut = useCallback(() => {
    sessionStorage.removeItem(pubkeyKey);
    retry();
  }, [retry]);

  const renderState = () => {
    const { status } = state;
    if (status === "starting" || status === "verifying")
      return (
        <S testID={`demo-auth-${status}`}>
          <UI.LoadingState
            label={status === "starting" ? "Preparing login" : "Verifying"}
          />
        </S>
      );
    if (status === "notConfigured")
      return (
        <S testID="demo-auth-not-configured">
          <UI.Notice
            tone="warning"
            title="Demo is not configured"
            description="This deployment has no receiving key (LINKY_DEMO_AUTH_SECRET_KEY), so logins cannot be accepted."
          />
        </S>
      );
    if (status === "loggedIn")
      return (
        <S gap="$lg" testID="demo-auth-logged-in">
          <T color="$colorMuted">Logged in as</T>
          <T testID="demo-auth-npub" wordWrap="break-word">
            {nip19.npubEncode(state.pubkey)}
          </T>
          <B testID="demo-auth-logout" variant="secondary" onPress={logOut}>
            Log out
          </B>
        </S>
      );
    if (status === "waiting") {
      const { openUrl, qrUrl } = LA.linkauthLinks({
        audience: location.origin,
        nonce: state.nonce,
        callbackUrl,
        signerApp: nightly ? "nightly" : "production",
        ...(signerAppUrl ? { signerAppUrl } : {}),
      });
      return (
        <S gap="$lg" testID="demo-auth-login">
          <B
            testID="demo-auth-open-linky"
            render={<a href={openUrl} />}
            role="link"
          >
            Log in with Linky
          </B>
          <T color="$colorMuted">Scan with Linky on your phone</T>
          <UI.QRCode
            testID="demo-auth-qr"
            value={qrUrl}
            accessibilityLabel="Login QR code"
          />
          <T color="$colorMuted">
            Any page can show a login code. Approve it only if you pressed Log
            in on this page yourself.
          </T>
          <S alignItems="center">
            <CopyBtn value={qrUrl} testID="demo-auth-copy-link" />
          </S>
          <S gap="$md">
            <B
              testID="demo-auth-other-signer"
              variant="ghost"
              size="sm"
              alignSelf="flex-start"
              onPress={() => {
                if (!otherOpen) state.connectOtherSigner();
                setOtherOpen(!otherOpen);
              }}
            >
              Use another Nostr signer
            </B>
            {otherOpen && (
              <>
                <T color="$colorMuted">
                  Other signers cannot verify this site, so they cannot tell you
                  who is asking. Approve only if you started this login here.
                </T>
                {state.uri === null ? (
                  <UI.LoadingState label="Connecting to relays" />
                ) : (
                  <S alignItems="flex-start" gap="$sm">
                    <CopyBtn value={state.uri} testID="demo-auth-copy-uri" />
                    <T
                      testID="demo-auth-uri-link"
                      render={<a href={state.uri} />}
                      variant="label"
                      color="$colorMuted"
                    >
                      Open in a signer on this device
                    </T>
                  </S>
                )}
              </>
            )}
          </S>
        </S>
      );
    }
    return (
      <S gap="$lg" testID={`demo-auth-${status}`}>
        <UI.Notice tone="danger" {...failureCopy[status]} />
        <B testID="demo-auth-retry" onPress={retry}>
          Try again
        </B>
      </S>
    );
  };

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale} content>
      <PageHeader
        eyebrow="Demo"
        title="Log in with Linky"
        subtitle="A reference integration of Log in with Linky: sign in to a website with your Nostr key, no password."
      />
      <PageCard testID="demo-auth-card">
        {state.status === "waiting" && (
          <UI.ListRow
            title="Use nightly"
            description={nightly ? "Latest build" : "Released app"}
            trailing={
              <UI.Switch
                accessibilityLabel="Use nightly"
                value={nightly}
                onValueChange={setNightly}
              />
            }
          />
        )}
        {renderState()}
      </PageCard>
      <PageCard>
        <T variant="title" color="$colorStrong">
          How it works
        </T>
        {howItWorks.map((p) => (
          <T key={p} color="$colorMuted">
            {p}
          </T>
        ))}
        <T render={<a href={docsUrl} />} color="$accent">
          Read the linkauth docs
        </T>
      </PageCard>
    </SiteLayout>
  );
}
