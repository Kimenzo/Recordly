import { useEffect, useState } from "react";
import { CountdownOverlay } from "./components/countdown/CountdownOverlay";
import { LaunchWindow } from "./components/launch/LaunchWindow";
import { SourceSelector } from "./components/launch/SourceSelector";
import { UpdateToastWindow } from "./components/launch/UpdateToastWindow";
import { Toaster } from "./components/ui/sonner";
import { ShortcutsConfigDialog } from "./components/video-editor/ShortcutsConfigDialog";
import VideoEditor from "./components/video-editor/VideoEditor";
import { useI18n } from "./contexts/I18nContext";
import { ShortcutsProvider } from "./contexts/ShortcutsContext";
import { loadAllCustomFonts } from "./lib/customFonts";

function getWindowTypeFromLocation(): string {
	const params = new URLSearchParams(window.location.search);
	const queryType = params.get("windowType") || "";
	if (queryType) {
		return queryType;
	}

	const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
	switch (pathname) {
		case "/":
			return "hud-overlay";
		case "/editor":
		case "/projects":
		case "/settings":
		case "/extensions":
		case "/export":
			return "editor";
		case "/hud-overlay":
		case "/launch":
		case "/record":
			return "hud-overlay";
		case "/source-selector":
		case "/sources":
			return "source-selector";
		case "/countdown":
			return "countdown";
		case "/update-toast":
			return "update-toast";
		default:
			return "editor";
	}
}

export default function App() {
	const [windowType, setWindowType] = useState("");
	const { t } = useI18n();

	useEffect(() => {
		const syncWindowType = () => {
			setWindowType(getWindowTypeFromLocation());
		};

		syncWindowType();
		window.addEventListener("popstate", syncWindowType);

		return () => {
			window.removeEventListener("popstate", syncWindowType);
		};
	}, []);

	useEffect(() => {
		const isMacOS = /mac/i.test(navigator.platform);

		if (
			windowType === "hud-overlay" ||
			windowType === "source-selector" ||
			windowType === "countdown" ||
			(windowType === "update-toast" && isMacOS)
		) {
			document.body.style.background = "transparent";
			document.documentElement.style.background = "transparent";
			document.getElementById("root")?.style.setProperty("background", "transparent");
		} else {
			document.body.style.background = "";
			document.documentElement.style.background = "";
			document.getElementById("root")?.style.removeProperty("background");
		}

		if (windowType === "hud-overlay" || windowType === "update-toast") {
			document.documentElement.style.overflow = "visible";
			document.body.style.overflow = "visible";
			document.getElementById("root")?.style.setProperty("overflow", "visible");
		} else {
			document.documentElement.style.overflow = "";
			document.body.style.overflow = "";
			document.getElementById("root")?.style.removeProperty("overflow");
		}

		loadAllCustomFonts().catch((error) => {
			console.error("Failed to load custom fonts:", error);
		});
	}, [windowType]);

	useEffect(() => {
		document.title =
			windowType === "editor"
				? t("app.editorTitle", "Recordly Editor")
				: t("app.name", "Recordly");
	}, [windowType, t]);

	switch (windowType) {
		case "hud-overlay":
			return (
				<>
					<LaunchWindow />
					<Toaster className="pointer-events-auto" />
				</>
			);
		case "source-selector":
			return <SourceSelector />;
		case "countdown":
			return <CountdownOverlay />;
		case "update-toast":
			return <UpdateToastWindow />;
		case "editor":
			return (
				<ShortcutsProvider>
					<VideoEditor />
					<ShortcutsConfigDialog />
				</ShortcutsProvider>
			);
		default:
			return (
				<div className="flex h-full w-full items-center justify-center bg-editor-bg text-foreground">
					<div className="flex items-center gap-4 rounded-2xl border border-foreground/10 bg-foreground/5 px-6 py-5 shadow-2xl shadow-black/30 backdrop-blur-xl">
						<img
							src="/app-icons/recordly-128.png"
							alt={t("app.name", "Recordly")}
							className="h-12 w-12 rounded-xl"
						/>
						<div>
							<h1 className="text-xl font-semibold tracking-tight">
								{t("app.name", "Recordly")}
							</h1>
							<p className="text-sm text-foreground/65">
								{t("app.subtitle", "Screen recording and editing")}
							</p>
						</div>
					</div>
				</div>
			);
	}
}
