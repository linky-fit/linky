import { Option, Schema } from "effect";
import { isRecord } from "../utils/unknown";
import type { InspectorRow } from "./inspector";

export type { InspectorRow };

export const INSPECTOR_REPORT_PATH = "/__inspector/report";
export const INSPECTOR_EVENTS_PATH = "/__inspector/events";
export const INSPECTOR_STREAM_PATH = "/__inspector/stream";
export const INSPECTOR_CLEAR_PATH = "/__inspector/clear";

export interface CollectedInspectorRow extends InspectorRow {
  id: number;
  client: string;
}

const InspectorChannel = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/),
);
export const isInspectorChannel = Schema.is(InspectorChannel);

const decodeInspectorRowWire = Schema.decodeUnknownOption(
  Schema.Struct({
    at: Schema.Finite,
    channel: InspectorChannel,
    context: Schema.optional(Schema.Unknown),
    links: Schema.optional(Schema.Unknown),
    payload: Schema.optional(Schema.Unknown),
    summary: Schema.String,
    tag: Schema.NonEmptyString,
  }),
);
const decodeCollectedInspectorRowWire = Schema.decodeUnknownOption(
  Schema.Struct({ client: Schema.String, id: Schema.Finite }),
);

const LEGACY_LINK_LABELS: Record<string, string> = {
  wrapIds: "wrap",
  rumorId: "rumor",
  clientId: "client",
};

const parseLinkValue = (value: unknown): string | string[] | null => {
  if (typeof value === "string") return value.length > 0 ? value : null;
  if (!Array.isArray(value)) return null;
  const strings = value.filter(
    (entry): entry is string => typeof entry === "string" && entry.length > 0,
  );
  return strings.length > 0 ? strings : null;
};

const parseInspectorRowLinks = (
  value: unknown,
): Record<string, string | string[]> => {
  if (!isRecord(value)) return {};
  const links: Record<string, string | string[]> = {};
  for (const [rawLabel, rawValue] of Object.entries(value)) {
    if (rawLabel === "relay") continue;
    const parsed = parseLinkValue(rawValue);
    if (parsed === null) continue;
    const label = LEGACY_LINK_LABELS[rawLabel] ?? rawLabel;
    const existing = links[label];
    links[label] =
      existing === undefined
        ? parsed
        : [
            ...(typeof existing === "string" ? [existing] : existing),
            ...(typeof parsed === "string" ? [parsed] : parsed),
          ];
  }
  return links;
};

const parseInspectorRowContext = (
  value: unknown,
  legacyLinks: unknown,
): Record<string, string> | undefined => {
  const context: Record<string, string> = {};
  if (isRecord(value)) {
    for (const [label, entry] of Object.entries(value)) {
      if (typeof entry === "string") context[label] = entry;
    }
  }
  if (
    context.relay === undefined &&
    isRecord(legacyLinks) &&
    typeof legacyLinks.relay === "string" &&
    legacyLinks.relay.length > 0
  ) {
    context.relay = legacyLinks.relay;
  }
  return Object.keys(context).length > 0 ? context : undefined;
};

export const parseInspectorRow = (value: unknown): InspectorRow | null => {
  const wire = Option.getOrNull(decodeInspectorRowWire(value));
  if (!wire) return null;
  const context = parseInspectorRowContext(wire.context, wire.links);
  return {
    at: wire.at,
    channel: wire.channel,
    tag: wire.tag,
    summary: wire.summary,
    links: parseInspectorRowLinks(wire.links),
    ...(context === undefined ? {} : { context }),
    payload: wire.payload,
  };
};

export const parseCollectedInspectorRow = (
  value: unknown,
): CollectedInspectorRow | null => {
  const wire = Option.getOrNull(decodeCollectedInspectorRowWire(value));
  const row = wire && parseInspectorRow(value);
  return wire && row ? { ...row, ...wire } : null;
};

export const inspectorLinkIds = (
  links: Record<string, string | string[]>,
): string[] =>
  Object.values(links).flatMap((v) => (typeof v === "string" ? [v] : v));
