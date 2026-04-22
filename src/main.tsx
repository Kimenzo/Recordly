import React from "react";
import ReactDOM from "react-dom/client";
import { RootErrorBoundary } from "./components/RootErrorBoundary";
import { BENTO_BRIDGE_CONTRACT_PURPOSE, BENTO_BRIDGE_CONTRACT_VERSION } from "../BentoBridge/src/protocol";
import { installBrowserElectronAPIShim } from "./platform/browserElectronAPI";
import "./index.css";

type WindowType = "editor" | "hud-overlay" | "source-selector" | "countdown" | "update-toast";

const WINDOW_ROUTE_ALIASES: Record<WindowType, string[]> = {
	editor: ["/editor", "/projects", "/settings", "/extensions", "/export"],
	"hud-overlay": ["/hud-overlay", "/launch", "/record"],
	"source-selector": ["/source-selector", "/sources"],
	countdown: ["/countdown"],
	"update-toast": ["/update-toast"],
};

const CANONICAL_ROUTE_BY_WINDOW_TYPE: Record<WindowType, string> = {
	editor: "/editor",
	"hud-overlay": "/hud-overlay",
	"source-selector": "/source-selector",
	countdown: "/countdown",
	"update-toast": "/update-toast",
};

document.documentElement.dataset.platform = /mac/i.test(navigator.platform) ? "macos" : "other";

function normalizePathname(pathname: string): string {
	return pathname.replace(/\/+$/, "") || "/";
}

function coerceWindowType(value: string | null): WindowType | null {
	if (
		value === "editor" ||
		value === "hud-overlay" ||
		value === "source-selector" ||
		value === "countdown" ||
		value === "update-toast"
	) {
		return value;
	}

	return null;
}

function resolveWindowTypeByPath(pathname: string): WindowType {
	const normalizedPathname = normalizePathname(pathname);
	if (normalizedPathname === "/") {
		return "hud-overlay";
	}

	for (const [windowType, aliases] of Object.entries(WINDOW_ROUTE_ALIASES) as Array<
		[WindowType, string[]]
	>) {
		if (aliases.includes(normalizedPathname)) {
			return windowType;
		}
	}

	return "editor";
}

function ensureSpaRoute(): void {
	if (window.location.protocol !== "http:" && window.location.protocol !== "https:") {
		return;
	}

	const searchParams = new URLSearchParams(window.location.search);
	const queryWindowType = coerceWindowType(searchParams.get("windowType"));
	const pathWindowType = resolveWindowTypeByPath(window.location.pathname);
	const resolvedWindowType = queryWindowType ?? pathWindowType;
	const canonicalPathname = CANONICAL_ROUTE_BY_WINDOW_TYPE[resolvedWindowType];

	searchParams.set("windowType", resolvedWindowType);

	const normalizedCurrentPath = normalizePathname(window.location.pathname);
	const nextSearch = searchParams.toString();
	const currentSearch = window.location.search.replace(/^\?/, "");
	const hasPathChanged = normalizedCurrentPath !== canonicalPathname;
	const hasSearchChanged = currentSearch !== nextSearch;

	if (!hasPathChanged && !hasSearchChanged) {
		return;
	}

	const nextUrl = `${canonicalPathname}?${nextSearch}${window.location.hash}`;
	window.history.replaceState({}, "", nextUrl);
}

function getBridgeContractError(): string | null {
	const searchParams = new URLSearchParams(window.location.search);
	if (searchParams.get("windowType") !== "editor") {
		return null;
	}

	const versionParam = searchParams.get("bridgeContractVersion");
	const purposeParam = searchParams.get("bridgePurpose");
	if (versionParam === null && purposeParam === null) {
		return null;
	}

	const version = Number(versionParam);
	if (!Number.isFinite(version) || version !== BENTO_BRIDGE_CONTRACT_VERSION) {
		return `Unsupported Recordly bridge contract version: ${String(versionParam || "missing")}. Expected ${BENTO_BRIDGE_CONTRACT_VERSION}.`;
	}

	if (purposeParam !== BENTO_BRIDGE_CONTRACT_PURPOSE) {
		return `Unsupported Recordly bridge purpose: ${String(purposeParam || "missing")}. Expected ${BENTO_BRIDGE_CONTRACT_PURPOSE}.`;
	}

	return null;
}

function formatBootstrapError(error: unknown): string {
	if (error instanceof Error) {
		return error.stack || error.message || "Unknown startup error";
	}

	if (typeof error === "string") {
		return error;
	}

	try {
		return JSON.stringify(error);
	} catch {
		return "Unknown startup error";
	}
}

function BootstrapFailureScreen({ error }: { error: unknown }) {
	const details = formatBootstrapError(error);

	return (
		<div className="flex min-h-screen w-full items-center justify-center bg-[#090909] px-6 py-10 text-white">
			<div className="w-full max-w-2xl rounded-[28px] border border-white/10 bg-white/5 p-8 shadow-[0_32px_100px_rgba(0,0,0,0.45)] backdrop-blur-xl">
				<div className="text-xs font-semibold uppercase tracking-[0.24em] text-white/45">
					Recordly startup failure
				</div>
				<h1 className="mt-4 text-3xl font-semibold tracking-tight">
					Recordly could not start
				</h1>
				<p className="mt-3 text-sm leading-7 text-white/72">
					The SPA failed during startup. Reload the page after checking the error details
					below.
				</p>
				<pre className="mt-6 max-h-72 overflow-auto rounded-2xl border border-white/10 bg-black/55 p-4 text-xs leading-5 text-white/60 whitespace-pre-wrap">
					{details}
				</pre>
				<button
					type="button"
					onClick={() => window.location.reload()}
					className="mt-6 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-white/90"
				>
					Reload app
				</button>
			</div>
		</div>
	);
}

installBrowserElectronAPIShim();
ensureSpaRoute();

void (async () => {
	try {
		const bridgeContractError = getBridgeContractError();
		if (bridgeContractError) {
			throw new Error(bridgeContractError);
		}

		const [{ default: App }, { I18nProvider }, { ThemeProvider }] = await Promise.all([
			import("./App.tsx"),
			import("./contexts/I18nContext.tsx"),
			import("./contexts/ThemeContext.tsx"),
		]);

		ReactDOM.createRoot(document.getElementById("root")!).render(
			<React.StrictMode>
				<RootErrorBoundary>
					<ThemeProvider>
						<I18nProvider>
							<App />
						</I18nProvider>
					</ThemeProvider>
				</RootErrorBoundary>
			</React.StrictMode>,
		);
	} catch (error) {
		const root = document.getElementById("root");
		if (!root) {
			const fallbackRoot = document.createElement("div");
			document.body.appendChild(fallbackRoot);
			ReactDOM.createRoot(fallbackRoot).render(
				<React.StrictMode>
					<BootstrapFailureScreen error={error} />
				</React.StrictMode>,
			);
			return;
		}

		ReactDOM.createRoot(root).render(
			<React.StrictMode>
				<BootstrapFailureScreen error={error} />
			</React.StrictMode>,
		);
	}
})();
