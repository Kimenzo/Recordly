import React from "react";

interface RootErrorBoundaryProps {
	children: React.ReactNode;
}

interface RootErrorBoundaryState {
	error: Error | null;
	componentStack: string | null;
}

function formatErrorDetails(error: Error | null, componentStack: string | null): string {
	const sections = [error?.stack ?? error?.message ?? "Unknown error"];
	if (componentStack) {
		sections.push(componentStack.trim());
	}
	return sections.filter((part) => part.length > 0).join("\n\n");
}

export class RootErrorBoundary extends React.Component<
	RootErrorBoundaryProps,
	RootErrorBoundaryState
> {
	state: RootErrorBoundaryState = {
		error: null,
		componentStack: null,
	};

	static getDerivedStateFromError(error: Error): RootErrorBoundaryState {
		return {
			error,
			componentStack: null,
		};
	}

	componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
		console.error("[RootErrorBoundary] Unhandled render error:", error, errorInfo);
		this.setState({
			error,
			componentStack: errorInfo.componentStack ?? null,
		});
	}

	handleReload = (): void => {
		window.location.reload();
	};

	handleCopyDetails = async (): Promise<void> => {
		const details = formatErrorDetails(this.state.error, this.state.componentStack);
		if (!details) {
			return;
		}

		try {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(details);
			}
		} catch {
			// Ignore clipboard failures.
		}
	};

	render(): React.ReactNode {
		const { error, componentStack } = this.state;
		if (!error) {
			return this.props.children;
		}

		const errorSummary = error.message || "The editor stopped rendering.";

		return (
			<div className="flex min-h-screen w-full items-center justify-center bg-[#090909] px-6 py-10 text-white">
				<div className="w-full max-w-3xl rounded-[28px] border border-white/10 bg-white/5 p-8 shadow-[0_32px_100px_rgba(0,0,0,0.45)] backdrop-blur-xl">
					<div className="text-xs font-semibold uppercase tracking-[0.24em] text-white/45">
						Recordly recovery screen
					</div>
					<h1 className="mt-4 text-3xl font-semibold tracking-tight">
						Recordly hit an unexpected error
					</h1>
					<p className="mt-3 max-w-2xl text-sm leading-7 text-white/72">
						The SPA stopped rendering. Reload the page to try again. If the error comes
						back, copy the details below and use them to trace the failure.
					</p>

					<div className="mt-6 rounded-2xl border border-white/10 bg-black/40 p-4">
						<div className="text-sm font-medium text-white/80">Error summary</div>
						<div className="mt-2 text-sm leading-6 text-white/70">{errorSummary}</div>
					</div>

					{componentStack ? (
						<pre className="mt-4 max-h-64 overflow-auto rounded-2xl border border-white/10 bg-black/55 p-4 text-xs leading-5 text-white/60 whitespace-pre-wrap">
							{componentStack.trim()}
						</pre>
					) : null}

					<div className="mt-6 flex flex-wrap gap-3">
						<button
							type="button"
							onClick={this.handleReload}
							className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-white/90"
						>
							Reload app
						</button>
						<button
							type="button"
							onClick={this.handleCopyDetails}
							className="rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
						>
							Copy error details
						</button>
					</div>

					<p className="mt-5 text-xs leading-6 text-white/45">
						If this keeps happening, the browser state may be stale. Clear the local app
						data and reopen the editor.
					</p>
				</div>
			</div>
		);
	}
}
