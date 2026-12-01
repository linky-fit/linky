import { useState } from "react";
import * as UI from "@linky-fit/ui";
import type { Section } from "../section";
import { sampleImage } from "../sample-image";
import { SampleTour, SampleTourScope } from "./tour-samples";

export const overlays: Section = {
  title: "Overlays",
  entries: {
    Dialog: () => {
      const [open, setOpen] = useState<"dialog" | "full" | null>(null);
      return (
        <UI.Stack>
          <UI.Row flexWrap="wrap">
            <UI.Button onPress={() => setOpen("dialog")}>Open dialog</UI.Button>
            <UI.Button variant="secondary" onPress={() => setOpen("full")}>
              Open full screen
            </UI.Button>
          </UI.Row>
          <UI.Dialog
            open={open !== null}
            onOpenChange={(next) => {
              if (!next) setOpen(null);
            }}
            fullScreen={open === "full"}
            title="Example dialog"
            description="A local demonstration."
            closeLabel="Close dialog"
            actions={<UI.Button onPress={() => setOpen(null)}>Done</UI.Button>}
          >
            <UI.Text>Dialog content</UI.Text>
          </UI.Dialog>
        </UI.Stack>
      );
    },
    Sheet: () => {
      const [open, setOpen] = useState<"titled" | "untitled" | null>(null);
      const close = () => setOpen(null);
      return (
        <UI.Stack>
          <UI.Row flexWrap="wrap">
            <UI.Button onPress={() => setOpen("titled")}>Open sheet</UI.Button>
            <UI.Button variant="secondary" onPress={() => setOpen("untitled")}>
              Without title
            </UI.Button>
          </UI.Row>
          <UI.Sheet
            open={open !== null}
            onOpenChange={(next) => {
              if (!next) close();
            }}
            title="Example sheet"
            hideTitle={open === "untitled"}
          >
            <UI.ListRow title="First action" onPress={close} />
            <UI.ListRow title="Second action" onPress={close} />
            <UI.Button variant="secondary" onPress={close}>
              Close sheet
            </UI.Button>
          </UI.Sheet>
        </UI.Stack>
      );
    },
    GuidedTour: () => <SampleTour />,
    TourTargets: () => <SampleTour />,
    TourTargetScope: () => <SampleTourScope />,
    PaymentBanner: () => {
      const [open, setOpen] = useState<
        "sending" | "sent" | "received" | "plain" | null
      >(null);
      const close = () => setOpen(null);
      return (
        <UI.Stack>
          <UI.Row flexWrap="wrap">
            <UI.Button onPress={() => setOpen("sending")}>Sending</UI.Button>
            <UI.Button variant="secondary" onPress={() => setOpen("sent")}>
              Sent
            </UI.Button>
            <UI.Button variant="secondary" onPress={() => setOpen("received")}>
              Received
            </UI.Button>
            <UI.Button variant="secondary" onPress={() => setOpen("plain")}>
              Without a party
            </UI.Button>
          </UI.Row>
          <UI.Card
            position="relative"
            height="$column"
            overflow="hidden"
            alignItems="center"
            justifyContent="flex-end"
          >
            <UI.Text color="$colorMuted">Positioned parent</UI.Text>
            {open === "sending" ? (
              <UI.PaymentBanner
                contained
                title="Sending…"
                amount="2,100"
                unit="sat"
                avatar={{ name: "Alex Rivers", uri: sampleImage }}
                direction="out"
                pending
              />
            ) : open === "sent" ? (
              <UI.PaymentBanner
                contained
                title="Sent"
                amount="2,100"
                unit="sat"
                avatar={{ name: "Alex Rivers", uri: sampleImage }}
                direction="out"
                onDismiss={close}
              />
            ) : open === "received" ? (
              <UI.PaymentBanner
                contained
                title="Received"
                amount="2,100"
                unit="sat"
                avatar={{ name: "Alex Rivers", uri: sampleImage }}
                direction="in"
                onDismiss={close}
              />
            ) : open === "plain" ? (
              <UI.PaymentBanner
                contained
                title="Topped up 21,000 sat."
                onDismiss={close}
              />
            ) : null}
          </UI.Card>
        </UI.Stack>
      );
    },
  },
};
