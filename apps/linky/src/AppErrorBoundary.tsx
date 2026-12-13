import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { RenderFailure } from "./BootScreens";
import { redactDiagnosticText } from "./platform/bootDiagnosticRedaction";
import { reportRenderError } from "./platform/bootGuard";

interface State {
  readonly failed: boolean;
  readonly error: unknown;
}

export class AppErrorBoundary extends Component<
  { readonly children: ReactNode },
  State
> {
  override state: State = { failed: false, error: null };
  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, error };
  }
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    reportRenderError(error, info.componentStack ?? null);
    reportAppLog({
      tag: "app.renderFailed",
      summary: "A render failed; the app shows its error",
      payload: {
        name: error instanceof Error ? error.name : typeof error,
        message: redactDiagnosticText(
          error instanceof Error ? error.message : String(error),
        ),
      },
    });
  }
  override render() {
    return this.state.failed ? (
      <RenderFailure error={this.state.error} />
    ) : (
      this.props.children
    );
  }
}
