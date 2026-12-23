import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { redactDiagnosticText } from "./platform/bootDiagnosticRedaction";
import { reportRenderError } from "./platform/bootGuard";
import { RenderFailure } from "./RenderFailure";

interface AppErrorBoundaryState {
  readonly failed: boolean;
  readonly error: unknown;
}

/** The Vite app's ErrorBoundary: a render that fails, before or after boot, ends on its error with the diagnostics download. */
export class AppErrorBoundary extends Component<
  { readonly children: ReactNode },
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { failed: false, error: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { failed: true, error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    reportRenderError(error, info.componentStack ?? null);
    reportAppLog({
      tag: "app.renderFailed",
      summary: "A render failed; the app shows its error",
      payload: {
        name: redactDiagnosticText(
          error instanceof Error ? error.name : typeof error,
        ),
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
