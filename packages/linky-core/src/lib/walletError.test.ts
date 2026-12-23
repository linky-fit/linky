import { expect, it } from "vitest";
import {
  installInspectorSink,
  type InspectorRow,
} from "../inspector/inspector";
import { walletError } from "./walletError";

it("logs a thrown error without its message, which can repeat a service's answer", () => {
  const rows: InspectorRow[] = [];
  installInspectorSink({
    enabled: () => true,
    report: (reported) => void rows.push(...reported),
  });

  walletError(new TypeError("refused k1=sentinel"), "payNotCompleted");

  expect(rows).toHaveLength(1);
  expect(rows[0]?.payload).toEqual({
    error: "TypeError",
    shown: "payNotCompleted",
  });
  expect(JSON.stringify(rows)).not.toContain("sentinel");
});
