import React from "react";
import ReactDOM from "react-dom/client";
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

installBrowserElectronAPIShim();
ensureSpaRoute();

void (async () => {
	const [{ default: App }, { I18nProvider }, { ThemeProvider }] = await Promise.all([
		import("./App.tsx"),
		import("./contexts/I18nContext.tsx"),
		import("./contexts/ThemeContext.tsx"),
	]);

	ReactDOM.createRoot(document.getElementById("root")!).render(
		<React.StrictMode>
			<ThemeProvider>
				<I18nProvider>
					<App />
				</I18nProvider>
			</ThemeProvider>
		</React.StrictMode>,
	);
})();
