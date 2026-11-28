/** One inspector timeline entry, as emitted; each app's collector stores and shows it. */
export interface InspectorRow {
  /** Wall-clock ms, stamped by the reporting app. */
  at: number;
  channel: string;
  /** Event type, e.g. "reactions.react", "WirePublished", "InboxRouted". */
  tag: string;
  /** One-line human description, prebuilt by the reporter. */
  summary: string;
  /** Correlating ids grouped by domain-defined labels. */
  links: Record<string, string | string[]>;
  /** Non-correlating location and environment metadata. */
  context?: Record<string, string>;
  /** Full serialized event, shown in the detail pane. */
  payload: unknown;
}

/** Where emitted rows go; each app installs its own before anything emits. */
export interface InspectorSink {
  /** Whether rows are wanted now; emitters skip building them otherwise. */
  readonly enabled: () => boolean;
  readonly report: (rows: InspectorRow[]) => void;
}

let sink: InspectorSink | null = null;

export const installInspectorSink = (next: InspectorSink): void => {
  sink = next;
};

export const getInspectorEmissionEnabled = (): boolean =>
  sink?.enabled() ?? false;

export const reportInspectorRows = (rows: InspectorRow[]): void => {
  sink?.report(rows);
};
