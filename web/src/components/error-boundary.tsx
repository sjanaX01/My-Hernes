"use client";

import React, { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[MyHernes ErrorBoundary]:", error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-8 flex max-w-md flex-col items-center justify-center rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center">
          <AlertTriangle className="size-8 text-destructive" />
          <h2 className="mt-3 text-base font-semibold text-foreground">
            {this.props.fallbackTitle || "Something went wrong in the chat UI"}
          </h2>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {this.state.error?.message || "An unexpected rendering error occurred."}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={this.handleReset}
            className="mt-4 gap-1.5 text-xs"
          >
            <RotateCcw className="size-3.5" />
            Try Again
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}