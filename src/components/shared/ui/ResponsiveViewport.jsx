import React from "react";
import { AlertTriangle } from "lucide-react";

/**
 * Error boundary + measurable container for 2D/3D CAD & BIM viewports.
 * Prevents WebGL/canvas crashes or collapsed flex parents from producing blank screens.
 */
export class ViewportErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full min-h-[260px] w-full flex-col items-center justify-center gap-2 bg-[#141414] p-4 text-center text-xs text-red-300">
          <AlertTriangle size={22} className="text-red-400" />
          <p className="font-semibold">3D / CAD Viewport Error</p>
          <p className="max-w-md text-[11px] text-slate-400">
            {this.state.error?.message || "Failed to initialize graphics context."}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="mt-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Retry Viewport
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function ResponsiveViewport({
  children,
  minHeight = "300px",
  className = "",
}) {
  return (
    <ViewportErrorBoundary>
      <div
        data-canvas-interactive="true"
        className={`relative w-full flex-1 min-w-0 overflow-hidden ${className}`}
        style={{ minHeight }}
      >
        {children}
      </div>
    </ViewportErrorBoundary>
  );
}
