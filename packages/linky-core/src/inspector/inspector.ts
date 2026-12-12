export interface InspectorRow {
  at: number;
  channel: string;
  tag: string;
  summary: string;
  links: Record<string, string | string[]>;
  context?: Record<string, string>;
  payload: unknown;
}

export interface InspectorSink {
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
