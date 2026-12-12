import { Inspector } from "@linky-fit/linkshu";
import { Layer, Stream } from "effect";
import { getInspectorEmissionEnabled, reportInspectorRows } from "./inspector";
import { linkshuEventToRow } from "./linkshuRows";

export const linkshuAppInspector: Layer.Layer<Inspector> = Layer.succeed(
  Inspector,
  {
    emit: (build) => {
      if (!getInspectorEmissionEnabled()) return;
      try {
        reportInspectorRows([linkshuEventToRow(build(), Date.now())]);
      } catch (error) {
        console.warn("[linky] linkshu inspector row mapping failed", error);
      }
    },
    events: Stream.empty,
  },
);
