import {
  EventId,
  RelayUrl,
  UnixSeconds,
  encodeNsec,
  NoRelayAcceptedEvent,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { translations } from "@linky-fit/linky-core/i18n/index";
import { statusAtom } from "@linky-fit/linky-core/state/shell/status";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { Exit } from "effect";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../test/dom";
import { render, settle } from "../../test/render";
import { useOnboarding, type Onboarding } from "../onboarding/onboarding";
import { OnboardingProvider } from "../onboarding/OnboardingProvider";
import { ProfileEditScreen } from "./ProfileEditScreen";
import { SelfieCapture } from "./SelfieCapture";

const de = translations.de;

const { publishProfile, uploadProfilePicture, pickFiles, reportAppLog } =
  vi.hoisted(() => ({
    publishProfile: vi.fn(),
    uploadProfilePicture: vi.fn(),
    pickFiles: vi.fn(),
    reportAppLog: vi.fn(),
  }));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    publishProfile,
    publishStatus: async () => Exit.void,
  }),
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({ reportAppLog }));
vi.mock("../files/privateFileUpload", () => ({ uploadProfilePicture }));
vi.mock("../platform/pickedFiles", () => ({
  pickFiles,
  pickSources: ["files"],
  releaseStagedFile: () => {},
}));
vi.mock(
  "@linky-fit/linky-core/react/profile/useProxyPaymentCurrencies",
  () => ({ useOwnProxyPaymentCurrencies: () => [] }),
);
vi.mock("./useOwnProfileRead", () => ({
  useOwnProfileRead: () => ({ read: "read" }),
}));

const refusedByRelay = new NoRelayAcceptedEvent({
  eventId: EventId.make("0".repeat(64)),
  kind: 0,
  sentAt: UnixSeconds.make(1_754_000_000),
  results: [
    {
      relay: RelayUrl.make("wss://relay.example/?token=secret"),
      accepted: false,
      detail: "blocked",
    },
  ],
});

const germanRegistry = () =>
  makeTestAppRegistry({
    ports: memoryKvPorts({ "linky.lang": "de" }).ports,
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(11))),
    }),
  });

const loggedError = (tag: string) =>
  reportAppLog.mock.calls.find(([row]) => row.tag === tag)?.[0].payload.error;

beforeEach(() => {
  publishProfile.mockResolvedValue(Exit.void);
  uploadProfilePicture.mockImplementation(async (picture: string) => picture);
});
afterEach(() => {
  vi.resetAllMocks();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("the profile editor", () => {
  const editAndSave = async () => {
    const registry = germanRegistry();
    const screen = await render(<ProfileEditScreen />, registry);
    await typeInto(
      byTestId<HTMLInputElement>(screen, "profile-edit-name"),
      "Anna",
    );
    await press(byTestId(screen, "profile-save"));
    await settle();
    return registry.get(statusAtom);
  };

  it("says that no relay took the profile", async () => {
    publishProfile.mockResolvedValue(Exit.fail(refusedByRelay));
    expect(await editAndSave()).toBe(de.onboardingPublishFailed);
    expect(loggedError("profile.saveFailed")).toBe("NoRelayAcceptedEvent");
  });

  it("says that the photo did not upload", async () => {
    uploadProfilePicture.mockRejectedValue(new Error("upload-failed:500"));
    expect(await editAndSave()).toBe(de.listingImageUploadFailed);
    expect(loggedError("profile.saveFailed")).toBe("upload-failed:500");
    expect(publishProfile).not.toHaveBeenCalled();
  });

  it("says that a picked photo could not be loaded", async () => {
    pickFiles.mockResolvedValue({
      _tag: "Picked",
      files: [{ type: "image/jpeg", blob: null, previewUri: null }],
    });
    const registry = germanRegistry();
    const screen = await render(<ProfileEditScreen />, registry);
    await press(buttonNamed(screen, de.profileUploadPhoto));
    await settle();
    expect(registry.get(statusAtom)).toBe(de.chatImageLoadFailed);
    expect(loggedError("profile.photoFailed")).toBe("image-load-failed");
  });
});

describe("creating a profile", () => {
  let onboarding: Onboarding;
  const Probe = () => {
    const current = useOnboarding();
    useEffect(() => {
      onboarding = current;
    });
    return null;
  };
  const draftProfile = async () => {
    await render(
      <OnboardingProvider>
        <Probe />
      </OnboardingProvider>,
      germanRegistry(),
    );
    await act(async () => void (await onboarding.createAccount()));
  };
  const confirmedError = async () => {
    await act(() => onboarding.confirmProfile());
    return onboarding.draft?.error;
  };

  it("says that no relay took the profile", async () => {
    publishProfile.mockResolvedValue(Exit.fail(refusedByRelay));
    await draftProfile();
    expect(await confirmedError()).toBe(de.onboardingPublishFailed);
    expect(loggedError("onboarding.createFailed")).toBe("NoRelayAcceptedEvent");
  });

  it("says that the photo did not upload", async () => {
    uploadProfilePicture.mockRejectedValue(new Error("upload-failed:500"));
    await draftProfile();
    expect(await confirmedError()).toBe(de.listingImageUploadFailed);
    expect(loggedError("onboarding.createFailed")).toBe("upload-failed:500");
  });

  const notAllowed = new DOMException("no camera", "NotAllowedError");
  it.each([
    ["is denied", () => Promise.reject(notAllowed), "scanPermissionDenied"],
    [
      "is missing",
      () => Promise.reject(new DOMException("no camera", "NotFoundError")),
      "scanCameraError",
    ],
    [
      "is allowed but does not play",
      async () => ({ getTracks: () => [] }),
      "scanCameraError",
    ],
  ] as const)(
    "explains a selfie camera that %s",
    async (_, getUserMedia, key) => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia },
      });
      const play = vi
        .spyOn(HTMLMediaElement.prototype, "play")
        .mockRejectedValue(notAllowed);
      await draftProfile();
      const onCancel = vi.fn();
      await render(
        <SelfieCapture
          onCancel={onCancel}
          onCaptured={() => {}}
          onError={onboarding.photoFailed}
        />,
      );
      await settle();
      play.mockRestore();
      expect(onboarding.draft?.error).toBe(de[key]);
      expect(onCancel).toHaveBeenCalled();
      expect(loggedError("profile.photoFailed")).toBe("no camera");
    },
  );
});
