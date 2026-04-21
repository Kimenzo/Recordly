import type { ProjectLibraryEntry } from "@/components/video-editor/ProjectBrowserDialog";
import { browserMediaStore } from "./browserMediaStore";

type BrowserProjectRecord = {
	project: unknown;
	name: string;
	updatedAt: number;
	thumbnailDataUrl: string | null;
};

type BrowserState = {
	currentVideoPath: string | null;
	currentRecordingSession: { videoPath: string; webcamPath?: string | null } | null;
	currentProjectPath: string | null;
	selectedSource: ProcessedDesktopSource | null;
	countdownDelay: number;
	recordingPreferences: {
		microphoneEnabled: boolean;
		microphoneDeviceId: string | null;
		systemAudioEnabled: boolean;
	};
	recordingState: boolean;
	shortcuts: unknown | null;
	whisperModelPath: string | null;
	whisperExecutablePath: string | null;
	recentProjectPaths: string[];
	microphoneSidecars: Record<string, string>;
};

type BrowserProjectLibraryEntry = ProjectLibraryEntry;

const BROWSER_STATE_STORAGE_KEY = "recordly:web:state:v1";
const BROWSER_PROJECT_STORAGE_KEY = "recordly:web:projects:v1";
const BROWSER_FILE_PREFIX = "browser://recordly/file/";
const BROWSER_PROJECT_PREFIX = "browser://recordly/project/";
const BROWSER_RECORDING_PREFIX = "browser://recordly/recording/";
const BROWSER_EXPORT_PREFIX = "browser://recordly/export/";
const BROWSER_SIDE_CAR_SUFFIX = ".mic.webm";

type RuntimeWindowType = "editor" | "hud-overlay" | "source-selector" | "countdown" | "update-toast";

const WINDOW_PATH_BY_TYPE: Record<RuntimeWindowType, string> = {
	editor: "/editor",
	"hud-overlay": "/hud-overlay",
	"source-selector": "/source-selector",
	countdown: "/countdown",
	"update-toast": "/update-toast",
};

let browserState = loadState();
const selectedSourceListeners = new Set<(source: ProcessedDesktopSource | null) => void>();
const recordingStateListeners = new Set<(state: { recording: boolean; sourceName: string }) => void>();

function getFallbackPlatform(): string {
	if (typeof navigator === "undefined") {
		return "win32";
	}

	const navigatorWithUserAgentData = navigator as Navigator & {
		userAgentData?: { platform?: string };
	};
	const platformSource = navigatorWithUserAgentData.userAgentData?.platform ?? navigator.userAgent ?? "";

	if (/mac|iphone|ipad|ipod/i.test(platformSource)) {
		return "darwin";
	}

	if (/linux/i.test(platformSource)) {
		return "linux";
	}

	return "win32";
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
	if (!raw) {
		return fallback;
	}

	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function loadState(): BrowserState {
	const fallback: BrowserState = {
		currentVideoPath: null,
		currentRecordingSession: null,
		currentProjectPath: null,
		selectedSource: null,
		countdownDelay: 3,
		recordingPreferences: {
			microphoneEnabled: false,
			microphoneDeviceId: null,
			systemAudioEnabled: false,
		},
		recordingState: false,
		shortcuts: null,
		whisperModelPath: null,
		whisperExecutablePath: null,
		recentProjectPaths: [],
		microphoneSidecars: {},
	};

	if (typeof window === "undefined") {
		return fallback;
	}

	return {
		...fallback,
		...safeParseJson<Partial<BrowserState>>(window.localStorage.getItem(BROWSER_STATE_STORAGE_KEY), {}),
		recordingPreferences: {
			...fallback.recordingPreferences,
			...safeParseJson<Partial<BrowserState["recordingPreferences"]>>(
				window.localStorage.getItem(`${BROWSER_STATE_STORAGE_KEY}:recordingPreferences`),
				{},
			),
		},
		recentProjectPaths: safeParseJson<string[]>(
			window.localStorage.getItem(`${BROWSER_STATE_STORAGE_KEY}:recentProjectPaths`),
			[],
		),
		microphoneSidecars: safeParseJson<Record<string, string>>(
			window.localStorage.getItem(`${BROWSER_STATE_STORAGE_KEY}:microphoneSidecars`),
			{},
		),
	};
}

function persistState(): void {
	if (typeof window === "undefined") {
		return;
	}

	try {
		window.localStorage.setItem(
			BROWSER_STATE_STORAGE_KEY,
			JSON.stringify({
				currentVideoPath: browserState.currentVideoPath,
				currentRecordingSession: browserState.currentRecordingSession,
				currentProjectPath: browserState.currentProjectPath,
				selectedSource: browserState.selectedSource,
				countdownDelay: browserState.countdownDelay,
				recordingState: browserState.recordingState,
				shortcuts: browserState.shortcuts,
				whisperModelPath: browserState.whisperModelPath,
				whisperExecutablePath: browserState.whisperExecutablePath,
			}),
		);
		window.localStorage.setItem(
			`${BROWSER_STATE_STORAGE_KEY}:recordingPreferences`,
			JSON.stringify(browserState.recordingPreferences),
		);
		window.localStorage.setItem(
			`${BROWSER_STATE_STORAGE_KEY}:recentProjectPaths`,
			JSON.stringify(browserState.recentProjectPaths),
		);
		window.localStorage.setItem(
			`${BROWSER_STATE_STORAGE_KEY}:microphoneSidecars`,
			JSON.stringify(browserState.microphoneSidecars),
		);
	} catch {
		// Best effort only.
	}
}

function persistProjects(projectStore: Record<string, BrowserProjectRecord>): void {
	if (typeof window === "undefined") {
		return;
	}

	try {
		window.localStorage.setItem(BROWSER_PROJECT_STORAGE_KEY, JSON.stringify(projectStore));
	} catch {
		// Best effort only.
	}
}

function loadProjects(): Record<string, BrowserProjectRecord> {
	if (typeof window === "undefined") {
		return {};
	}

	return safeParseJson<Record<string, BrowserProjectRecord>>(
		window.localStorage.getItem(BROWSER_PROJECT_STORAGE_KEY),
		{},
	);
}

function saveProjects(projectStore: Record<string, BrowserProjectRecord>): void {
	persistProjects(projectStore);
}

function normalizeFileName(fileName: string): string {
	return fileName.trim().replace(/[\\/<>:"|?*\x00-\x1f]+/g, "-") || "file";
}

function createSyntheticPath(prefix: string, fileName: string): string {
	const uuid = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(16).slice(2)}`;
	return `${prefix}${uuid}-${normalizeFileName(fileName)}`;
}

function createBrowserSource(sourceType: "screen" | "window"): ProcessedDesktopSource {
	return sourceType === "screen"
		? {
			id: "screen:browser-primary",
			name: "Browser Screen",
			display_id: "browser",
			thumbnail: null,
			appIcon: null,
			sourceType: "screen",
			originalName: "Browser Screen",
		}
		: {
			id: "window:browser-tab",
			name: "Browser Window",
			display_id: "browser",
			thumbnail: null,
			appIcon: null,
			sourceType: "window",
			originalName: "Browser Window",
			windowTitle: "Recordly Browser Window",
		};
}

function normalizeBrowserManagedPath(path: string): string {
	const trimmed = path.trim();
	if (!/^file:\/\//i.test(trimmed)) {
		return trimmed;
	}

	try {
		const url = new URL(trimmed);
		const decodedPathname = decodeURIComponent(url.pathname);
		if (/^\/?browser:\/\//i.test(decodedPathname)) {
			return decodedPathname.replace(/^\//, "");
		}
	} catch {
		// Keep the original path if it cannot be parsed as a file URL.
	}

	return trimmed;
}

async function isResolvablePath(path: string | null): Promise<boolean> {
	if (!path) {
		return false;
	}

	const normalizedPath = normalizeBrowserManagedPath(path);
	if (await browserMediaStore.hasFile(normalizedPath)) {
		return true;
	}

	return /^(blob:|data:|https?:|file:)/i.test(normalizedPath);
}

function navigateToWindowType(windowType: RuntimeWindowType, options: { replace?: boolean } = {}): void {
	if (typeof window === "undefined") {
		return;
	}

	const path = WINDOW_PATH_BY_TYPE[windowType];
	const nextUrl = new URL(window.location.href);
	nextUrl.pathname = path;
	nextUrl.searchParams.set("windowType", windowType);

	if (options.replace) {
		window.history.replaceState({}, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
	} else {
		window.history.pushState({}, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
	}

	window.dispatchEvent(new Event("popstate"));
}

function isSourceSelectorRoute(): boolean {
	if (typeof window === "undefined") {
		return false;
	}

	return /(^|\/)source-selector(\/|$)/.test(window.location.pathname);
}

function defaultSelectedSource(): ProcessedDesktopSource {
	return browserState.selectedSource ?? createBrowserSource("screen");
}

function emitSelectedSourceChanged(source: ProcessedDesktopSource | null): void {
	for (const listener of selectedSourceListeners) {
		try {
			listener(source);
		} catch {
			// Ignore listener failures.
		}
	}
}

function emitRecordingStateChanged(recording: boolean, sourceName: string): void {
	for (const listener of recordingStateListeners) {
		try {
			listener({ recording, sourceName });
		} catch {
			// Ignore listener failures.
		}
	}
}

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array<ArrayBufferLike>): ArrayBuffer {
	if (bytes instanceof ArrayBuffer) {
		return bytes.slice(0);
	}

	const copied = new Uint8Array(bytes.byteLength);
	copied.set(bytes);
	return copied.buffer;
}

async function pickFile(accept: string): Promise<File | null> {
	if (typeof document === "undefined") {
		return null;
	}

	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = accept;
		input.style.position = "fixed";
		input.style.left = "-10000px";
		input.style.top = "-10000px";
		document.body.appendChild(input);

		const cleanup = () => {
			input.remove();
		};

		input.addEventListener(
			"change",
			() => {
				const file = input.files?.[0] ?? null;
				cleanup();
				resolve(file);
			},
			{ once: true },
		);

		input.addEventListener(
			"cancel",
			() => {
				cleanup();
				resolve(null);
			},
			{ once: true },
		);

		input.click();
	});
}

function triggerDownload(bytes: ArrayBuffer | Uint8Array, fileName: string): void {
	if (typeof document === "undefined") {
		return;
	}

	const payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	const blob = new Blob([toArrayBuffer(payload)], { type: "application/octet-stream" });
	const objectUrl = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = objectUrl;
	anchor.download = normalizeFileName(fileName);
	anchor.rel = "noopener";
	anchor.style.display = "none";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function saveRecentProjectPath(projectPath: string): void {
	browserState.recentProjectPaths = [
		projectPath,
		...browserState.recentProjectPaths.filter((path) => path !== projectPath),
	].slice(0, 24);
}

function readProjectStore(): Record<string, BrowserProjectRecord> {
	return loadProjects();
}

function writeProjectStore(projectStore: Record<string, BrowserProjectRecord>): void {
	saveProjects(projectStore);
}

function buildProjectLibraryEntries(): BrowserProjectLibraryEntry[] {
	const projectStore = readProjectStore();
	return Object.entries(projectStore)
		.sort(([, left], [, right]) => right.updatedAt - left.updatedAt)
		.map(([path, record]) => ({
			path,
			name: record.name,
			updatedAt: record.updatedAt,
			thumbnailPath: null,
			isCurrent: browserState.currentProjectPath === path,
			isInProjectsDirectory: false,
		}));
}

function getProjectRecord(path: string): BrowserProjectRecord | null {
	const projectStore = readProjectStore();
	return projectStore[path] ?? null;
}

function setProjectRecord(path: string, record: BrowserProjectRecord): void {
	const projectStore = readProjectStore();
	projectStore[path] = record;
	writeProjectStore(projectStore);
	browserState.currentProjectPath = path;
	saveRecentProjectPath(path);
	persistState();
}

function guessMimeType(fileName: string): string {
	const normalized = fileName.toLowerCase();
	if (normalized.endsWith(".mp4") || normalized.endsWith(".m4v")) return "video/mp4";
	if (normalized.endsWith(".mov")) return "video/quicktime";
	if (normalized.endsWith(".webm")) return "video/webm";
	if (normalized.endsWith(".mkv")) return "video/x-matroska";
	if (normalized.endsWith(".avi")) return "video/x-msvideo";
	if (normalized.endsWith(".mp3")) return "audio/mpeg";
	if (normalized.endsWith(".wav")) return "audio/wav";
	if (normalized.endsWith(".m4a")) return "audio/mp4";
	if (normalized.endsWith(".aac")) return "audio/aac";
	if (normalized.endsWith(".ogg")) return "audio/ogg";
	if (normalized.endsWith(".opus")) return "audio/ogg;codecs=opus";
	if (normalized.endsWith(".flac")) return "audio/flac";
	if (normalized.endsWith(".jpg") || normalized.endsWith(".jpeg")) return "image/jpeg";
	if (normalized.endsWith(".png")) return "image/png";
	if (normalized.endsWith(".webp")) return "image/webp";
	if (normalized.endsWith(".gif")) return "image/gif";
	return "application/octet-stream";
}

async function registerPickedFile(file: File, pathPrefix: string): Promise<string> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const path = createSyntheticPath(pathPrefix, file.name);
	await browserMediaStore.registerFile({
		path,
		name: file.name,
		mimeType: file.type || guessMimeType(file.name),
		bytes,
	});
	return path;
}

async function readBytesFromResource(resource: string): Promise<Uint8Array | null> {
	const normalizedResource = normalizeBrowserManagedPath(resource);
	const browserBytes = await browserMediaStore.readBytes(normalizedResource);
	if (browserBytes) {
		return browserBytes;
	}

	if (normalizedResource.startsWith("blob:") || normalizedResource.startsWith("http:") || normalizedResource.startsWith("https:") || normalizedResource.startsWith("data:")) {
		try {
			const response = await fetch(normalizedResource);
			if (!response.ok) {
				return null;
			}
			return new Uint8Array(await response.arrayBuffer());
		} catch {
			return null;
		}
	}

	return null;
}

async function getBinaryUrlResponse(path: string): Promise<{ success: boolean; url?: string }> {
	const objectUrl = await browserMediaStore.resolveUrl(normalizeBrowserManagedPath(path));
	if (!objectUrl) {
		return { success: false };
	}

	return { success: true, url: objectUrl };
}

function updateCurrentVideoPath(path: string | null): void {
	browserState.currentVideoPath = path;
	persistState();
}

function updateCurrentRecordingSession(session: { videoPath: string; webcamPath?: string | null } | null): void {
	browserState.currentRecordingSession = session;
	if (session?.videoPath) {
		browserState.currentVideoPath = session.videoPath;
	}
	persistState();
}

function updateRecordingState(recording: boolean): void {
	browserState.recordingState = recording;
	persistState();
	emitRecordingStateChanged(recording, browserState.selectedSource?.name ?? defaultSelectedSource().name);
}

function updateSelectedSource(source: ProcessedDesktopSource | null): void {
	browserState.selectedSource = source;
	persistState();
	emitSelectedSourceChanged(source);
}

function updateRecordingPreferences(partial: Partial<BrowserState["recordingPreferences"]>): void {
	browserState.recordingPreferences = {
		...browserState.recordingPreferences,
		...partial,
	};
	persistState();
}

function updateWhisperPath(kind: "model" | "executable", path: string | null): void {
	if (kind === "model") {
		browserState.whisperModelPath = path;
	} else {
		browserState.whisperExecutablePath = path;
	}
	persistState();
}

const missingMethods = new Set([
	"startNativeScreenRecording",
	"stopNativeScreenRecording",
	"recoverNativeScreenRecording",
	"pauseNativeScreenRecording",
	"resumeNativeScreenRecording",
	"isNativeWindowsCaptureAvailable",
	"nativeVideoExportStart",
	"nativeVideoExportWriteFrame",
	"nativeVideoExportFinish",
	"nativeVideoExportCancel",
	"muxExportedVideoAudio",
]);

function createFallbackMethod(methodName: string): (...args: unknown[]) => unknown {
	if (missingMethods.has(methodName)) {
		return () => undefined;
	}

	if (methodName.startsWith("on")) {
		return () => () => undefined;
	}

	if (methodName.startsWith("get")) {
		return async () => ({ success: true });
	}

	if (methodName.startsWith("set") || methodName.startsWith("save") || methodName.startsWith("open") || methodName.startsWith("delete") || methodName.startsWith("download") || methodName.startsWith("install") || methodName.startsWith("check") || methodName.startsWith("defer") || methodName.startsWith("skip") || methodName.startsWith("switch") || methodName.startsWith("show") || methodName.startsWith("hide") || methodName.startsWith("close") || methodName.startsWith("reveal") || methodName.startsWith("select") || methodName.startsWith("clear") || methodName.startsWith("stop") || methodName.startsWith("pause") || methodName.startsWith("resume") || methodName.startsWith("start") || methodName.startsWith("store") || methodName.startsWith("write") || methodName.startsWith("mux")) {
		return async () => ({ success: true });
	}

	return async () => ({ success: true });
}

const browserElectronAPIImpl = {
	async getPlatform() {
		return getFallbackPlatform();
	},

	async getAssetBasePath() {
		return window.location.origin;
	},

	async openExternalUrl(url: string) {
		window.open(url, "_blank", "noopener,noreferrer");
		return { success: true };
	},

	async getSources() {
		return [createBrowserSource("screen"), createBrowserSource("window")];
	},

	async getSelectedSource() {
		if (!browserState.selectedSource) {
			updateSelectedSource(createBrowserSource("screen"));
		}

		return browserState.selectedSource;
	},

	async selectSource(source: ProcessedDesktopSource) {
		updateSelectedSource(source);
		if (isSourceSelectorRoute()) {
			navigateToWindowType("hud-overlay");
		}
		return source;
	},

	async openSourceSelector() {
		navigateToWindowType("source-selector");
		return { success: true };
	},

	async switchToEditor() {
		navigateToWindowType("editor");
		return { success: true };
	},

	async startCountdown(delaySeconds: number) {
		navigateToWindowType("countdown");
		const delayMs = Number.isFinite(delaySeconds) ? Math.max(0, delaySeconds * 1000) : 0;
		if (delayMs > 0) {
			await new Promise<void>((resolve) => {
				window.setTimeout(() => resolve(), delayMs);
			});
		}
		navigateToWindowType("hud-overlay", { replace: true });
		return { success: true, cancelled: false };
	},

	async showSourceHighlight() {
		return { success: true };
	},

	async getRecordingPreferences() {
		return { success: true, ...browserState.recordingPreferences };
	},

	async setRecordingPreferences(partial: Partial<BrowserState["recordingPreferences"]>) {
		updateRecordingPreferences(partial);
	},

	async getCountdownDelay() {
		return { success: true, delay: browserState.countdownDelay };
	},

	async setCountdownDelay(delay: number) {
		browserState.countdownDelay = delay;
		persistState();
	},

	async getShortcuts() {
		return browserState.shortcuts;
	},

	async saveShortcuts(shortcuts: unknown) {
		browserState.shortcuts = shortcuts;
		persistState();
	},

	async getCurrentVideoPath() {
		return (await isResolvablePath(browserState.currentVideoPath))
			? { success: true, path: browserState.currentVideoPath }
			: { success: false, path: null };
	},

	async setCurrentVideoPath(path: string) {
		updateCurrentVideoPath(path);
	},

	async clearCurrentVideoPath() {
		updateCurrentVideoPath(null);
	},

	async getCurrentRecordingSession() {
		return browserState.currentRecordingSession
			? { success: true, session: browserState.currentRecordingSession }
			: { success: false, session: null };
	},

	async setCurrentRecordingSession(session: { videoPath: string; webcamPath?: string | null } | null) {
		updateCurrentRecordingSession(session);
	},

	async getRecordedVideoPath() {
		return (await isResolvablePath(browserState.currentVideoPath))
			? { success: true, path: browserState.currentVideoPath }
			: { success: false, path: null };
	},

	async getWhisperSmallModelStatus() {
		const path = browserState.whisperModelPath
			? normalizeBrowserManagedPath(browserState.whisperModelPath)
			: null;
		const exists = path ? await browserMediaStore.hasFile(path) : false;
		return path
			? { success: true, exists, path: exists ? path : null }
			: { success: true, exists: false, path: null };
	},

	async downloadWhisperSmallModel() {
		return {
			success: false,
			error: "Automatic Whisper model download is not available in the browser build yet.",
		};
	},

	async deleteWhisperSmallModel() {
		const path = browserState.whisperModelPath;
		if (path) {
			await browserMediaStore.deleteFile(normalizeBrowserManagedPath(path));
		}
		updateWhisperPath("model", null);
		return { success: true };
	},

	async openVideoFilePicker() {
		const file = await pickFile("video/*,.mp4,.mov,.webm,.mkv,.avi");
		if (!file) {
			return { success: false };
		}

		const path = await registerPickedFile(file, BROWSER_FILE_PREFIX);
		updateCurrentVideoPath(path);
		return { success: true, path };
	},

	async openAudioFilePicker() {
		const file = await pickFile("audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac");
		if (!file) {
			return { success: false };
		}

		const path = await registerPickedFile(file, BROWSER_FILE_PREFIX);
		return { success: true, path };
	},

	async openWhisperModelPicker() {
		const file = await pickFile(".bin,.gguf,.ggml,.pt,.onnx,.model,application/octet-stream");
		if (!file) {
			return { success: false };
		}

		const path = await registerPickedFile(file, BROWSER_FILE_PREFIX);
		updateWhisperPath("model", path);
		return { success: true, path };
	},

	async openWhisperExecutablePicker() {
		const file = await pickFile(".exe,.app,.sh,application/octet-stream");
		if (!file) {
			return { success: false };
		}

		const path = await registerPickedFile(file, BROWSER_FILE_PREFIX);
		updateWhisperPath("executable", path);
		return { success: true, path };
	},

	async listAssetDirectory() {
		return { success: true, files: [] };
	},

	async readLocalFile(filePath: string) {
		const bytes = await readBytesFromResource(filePath);
		return bytes ? { success: true, data: bytes } : { success: false, error: "File not available in browser storage." };
	},

	async generateWallpaperThumbnail(filePath: string) {
		const bytes = await readBytesFromResource(filePath);
		if (!bytes) {
			return { success: false, error: "File not available in browser storage." };
		}

		return { success: true, data: bytes };
	},

	async getLocalMediaUrl(filePath: string) {
		return getBinaryUrlResponse(filePath);
	},

	async saveExportedVideo(videoData: ArrayBuffer | Uint8Array, fileName: string) {
		const path = createSyntheticPath(BROWSER_EXPORT_PREFIX, fileName);
		const bytes = videoData instanceof Uint8Array ? videoData : new Uint8Array(videoData);
		await browserMediaStore.registerFile({
			path,
			name: fileName,
			mimeType: guessMimeType(fileName),
			bytes,
		});
		triggerDownload(bytes, fileName);
		return { success: true, path };
	},

	async writeExportedVideoToPath(videoData: ArrayBuffer | Uint8Array, targetPath: string) {
		const name = targetPath.split(/[\\/]/).pop() || "export.webm";
		const bytes = videoData instanceof Uint8Array ? videoData : new Uint8Array(videoData);
		await browserMediaStore.registerFile({
			path: targetPath,
			name,
			mimeType: guessMimeType(name),
			bytes,
		});
		triggerDownload(bytes, name);
		return { success: true, path: targetPath };
	},

	async storeRecordedVideo(videoData: ArrayBuffer | Uint8Array, fileName: string) {
		const path = createSyntheticPath(BROWSER_RECORDING_PREFIX, fileName);
		const bytes = videoData instanceof Uint8Array ? videoData : new Uint8Array(videoData);
		await browserMediaStore.registerFile({
			path,
			name: fileName,
			mimeType: guessMimeType(fileName),
			bytes,
		});
		triggerDownload(bytes, fileName);
		updateCurrentVideoPath(path);
		updateCurrentRecordingSession({ videoPath: path, webcamPath: browserState.currentRecordingSession?.webcamPath ?? null });
		return { success: true, path };
	},

	async storeMicrophoneSidecar(audioData: ArrayBuffer | Uint8Array, videoPath: string) {
		const sidecarPath = `${videoPath}${BROWSER_SIDE_CAR_SUFFIX}`;
		const bytes = audioData instanceof Uint8Array ? audioData : new Uint8Array(audioData);
		const normalizedVideoPath = normalizeBrowserManagedPath(videoPath);
		await browserMediaStore.registerFile({
			path: sidecarPath,
			name: sidecarPath.split(/[\\/]/).pop() || "mic.webm",
			mimeType: "audio/webm",
			bytes,
		});
		browserState.microphoneSidecars[normalizedVideoPath] = sidecarPath;
		persistState();
		return { success: true, path: sidecarPath };
	},

	async getVideoAudioFallbackPaths(videoPath: string) {
		const normalizedVideoPath = normalizeBrowserManagedPath(videoPath);
		const sidecarPath =
			browserState.microphoneSidecars[normalizedVideoPath] ??
			browserState.microphoneSidecars[videoPath];
		return { success: true, paths: sidecarPath ? [sidecarPath] : [] };
	},

	async deleteRecordingFile(filePath: string) {
		const normalizedPath = normalizeBrowserManagedPath(filePath);
		await browserMediaStore.deleteFile(normalizedPath);

		const currentVideoPath = browserState.currentVideoPath
			? normalizeBrowserManagedPath(browserState.currentVideoPath)
			: null;
		if (currentVideoPath === normalizedPath) {
			updateCurrentVideoPath(null);
		}

		const currentSessionVideoPath = browserState.currentRecordingSession?.videoPath
			? normalizeBrowserManagedPath(browserState.currentRecordingSession.videoPath)
			: null;
		if (currentSessionVideoPath === normalizedPath) {
			updateCurrentRecordingSession(null);
		}

		const sidecarPath = browserState.microphoneSidecars[filePath] ?? browserState.microphoneSidecars[normalizedPath];
		if (sidecarPath) {
			delete browserState.microphoneSidecars[filePath];
			delete browserState.microphoneSidecars[normalizedPath];
			await browserMediaStore.deleteFile(normalizeBrowserManagedPath(sidecarPath));
			persistState();
		}

		return { success: true };
	},

	async setRecordingState(recording: boolean) {
		updateRecordingState(recording);
	},

	async getCursorTelemetry() {
		return { success: true, samples: [] };
	},

	async getSystemCursorAssets() {
		return { success: true, cursors: {} };
	},

	async getAccessibilityPermissionStatus() {
		return { success: true, trusted: true, prompted: false };
	},

	async requestAccessibilityPermission() {
		return { success: true, trusted: true, prompted: false };
	},

	async getScreenRecordingPermissionStatus() {
		return { success: true, status: "granted" };
	},

	async openScreenRecordingPreferences() {
		return { success: true };
	},

	async openAccessibilityPreferences() {
		return { success: true };
	},

	async listProjectFiles() {
		return { success: true, entries: buildProjectLibraryEntries() };
	},

	async loadCurrentProjectFile() {
		const path = browserState.currentProjectPath;
		const record = path ? getProjectRecord(path) : null;
		if (!path || !record) {
			return { success: false };
		}

		return { success: true, project: record.project, path };
	},

	async saveProjectFile(project: unknown, fileNameBase: string, targetProjectPath?: string | null, thumbnailDataUrl?: string | null) {
		const path = targetProjectPath ?? createSyntheticPath(BROWSER_PROJECT_PREFIX, `${fileNameBase}.json`);
		setProjectRecord(path, {
			project,
			name: normalizeFileName(fileNameBase),
			updatedAt: Date.now(),
			thumbnailDataUrl: thumbnailDataUrl ?? null,
		});
		return { success: true, path };
	},

	async openProjectFileAtPath(projectPath: string) {
		const record = getProjectRecord(projectPath);
		if (!record) {
			return { success: false, message: "Project not found" };
		}

		browserState.currentProjectPath = projectPath;
		saveRecentProjectPath(projectPath);
		persistState();
		return { success: true, project: record.project, path: projectPath };
	},

	async openRecordingsFolder() {
		return { success: true };
	},

	async revealInFolder() {
		return { success: true };
	},

	async getWhisperExecutablePath() {
		return browserState.whisperExecutablePath ? { success: true, path: browserState.whisperExecutablePath } : { success: false };
	},

	async getCurrentUpdateToastPayload() {
		return null;
	},

	async getUpdateStatusSummary() {
		return { status: "idle", currentVersion: "", availableVersion: null };
	},

	onUpdateToastStateChanged() {
		return () => undefined;
	},

	onSelectedSourceChanged(callback: (source: ProcessedDesktopSource | null) => void) {
		selectedSourceListeners.add(callback);
		return () => selectedSourceListeners.delete(callback);
	},

	onRecordingStateChanged(callback: (state: { recording: boolean; sourceName: string }) => void) {
		recordingStateListeners.add(callback);
		return () => recordingStateListeners.delete(callback);
	},

	onStopRecordingFromTray() {
		return () => undefined;
	},

	onRecordingInterrupted() {
		return () => undefined;
	},

	onCursorStateChanged() {
		return () => undefined;
	},

	onRequestSaveBeforeClose() {
		return () => undefined;
	},

	onMenuLoadProject() {
		return () => undefined;
	},

	onMenuSaveProject() {
		return () => undefined;
	},

	onMenuSaveProjectAs() {
		return () => undefined;
	},

	onWhisperSmallModelDownloadProgress() {
		return () => undefined;
	},

	async getWhisperSmallModelDownloadStatus() {
		return { success: true, status: "idle", progress: 0 };
	},

	async setHasUnsavedChanges() {
		return undefined;
	},

	async checkForAppUpdates() {
		return { success: true };
	},

	async dismissUpdateToast() {
		return { success: true };
	},

	async downloadAvailableUpdate() {
		return { success: false, error: "Update downloads are not available in the browser build." };
	},

	async installDownloadedUpdate() {
		return { success: false, error: "Update installation is not available in the browser build." };
	},

	async deferDownloadedUpdate() {
		return { success: true };
	},

	async skipUpdateVersion() {
		return { success: true };
	},

	async getLastNativeCaptureDiagnostics() {
		return {
			success: true,
			diagnostics: {
				backend: "browser-store",
				phase: "availability",
				timestamp: new Date().toISOString(),
				supported: false,
			},
		};
	},

	async extensionsDiscover() {
		return [];
	},

	async generateAutoCaptions() {
		return { success: false, error: "Automatic captions are not available in the browser build yet." };
	},
};

const browserElectronAPIProxy = new Proxy(browserElectronAPIImpl, {
	get(target, property, receiver) {
		if (typeof property !== "string") {
			return Reflect.get(target, property, receiver);
		}

		const existing = Reflect.get(target, property, receiver);
		if (existing !== undefined) {
			return existing;
		}

		return createFallbackMethod(property);
	},
}) as unknown as Window["electronAPI"];

export function installBrowserElectronAPIShim(): Window["electronAPI"] {
	if (typeof window === "undefined") {
		return browserElectronAPIProxy;
	}

	if (window.electronAPI) {
		return window.electronAPI;
	}

	window.addEventListener("beforeunload", browserMediaStore.revokeObjectUrls, { once: true });
	window.electronAPI = browserElectronAPIProxy;
	return window.electronAPI;
}
