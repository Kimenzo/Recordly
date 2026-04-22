export const BENTO_BRIDGE_API_VERSION = 'v1' as const;
export const BENTO_BRIDGE_API_PREFIX = '/api/recordly/v1' as const;
export const BENTO_BRIDGE_CONTRACT_VERSION = 1 as const;
export const BENTO_BRIDGE_CONTRACT_PURPOSE = 'recorder' as const;

export type BentoBridgeContractPurpose = typeof BENTO_BRIDGE_CONTRACT_PURPOSE;

export interface BentoBridgeContract {
	schemaVersion: typeof BENTO_BRIDGE_CONTRACT_VERSION;
	purpose: BentoBridgeContractPurpose;
}

export const BENTO_BRIDGE_CONTRACT: BentoBridgeContract = {
	schemaVersion: BENTO_BRIDGE_CONTRACT_VERSION,
	purpose: BENTO_BRIDGE_CONTRACT_PURPOSE,
};

export type BentoBridgeMode = 'native' | 'ffmpeg';
export type BentoBridgeEditorMode = 'compact' | 'full';
export type BentoBridgeExportFormat = 'mp4' | 'gif' | 'webm';
export type BentoBridgeSourceKind = 'display' | 'window' | 'application';

export interface BentoBridgeRecordingSource {
	id: string;
	kind: BentoBridgeSourceKind;
	label: string;
	displayId?: number;
	windowId?: number;
	applicationId?: string;
	appName?: string;
	workspaceId?: string;
}

export interface BentoBridgeContext {
	agentId?: string;
	taskId?: string;
	triggeredBy?: string;
	description?: string;
}

export interface BentoBridgeStartRecordingRequest {
	contract: BentoBridgeContract;
	source: BentoBridgeRecordingSource;
	mode: BentoBridgeMode;
	captureSystemAudio?: boolean;
	captureMicrophone?: boolean;
	microphoneDeviceId?: string | null;
	microphoneLabel?: string | null;
	context?: BentoBridgeContext;
}

export interface BentoBridgeStartRecordingResponse {
	contract: BentoBridgeContract;
	sessionId: string;
	state: 'recording' | 'queued';
	outputPath?: string | null;
	webcamPath?: string | null;
	mode: BentoBridgeMode;
}

export interface BentoBridgeStopRecordingRequest {
	contract: BentoBridgeContract;
	sessionId: string;
	reason?: string;
}

export interface BentoBridgeStopRecordingResponse {
	contract: BentoBridgeContract;
	sessionId: string;
	state: 'stopped' | 'saved';
	outputPath: string;
	webcamPath?: string | null;
	projectPath?: string | null;
}

export interface BentoBridgeOpenEditorRequest {
	contract: BentoBridgeContract;
	sessionId?: string;
	sourcePath?: string | null;
	projectPath?: string | null;
	mode?: BentoBridgeEditorMode;
	hidden?: boolean;
	context?: BentoBridgeContext;
}

export interface BentoBridgeOpenEditorResponse {
	contract: BentoBridgeContract;
	state: 'opened';
	mode: BentoBridgeEditorMode;
	url?: string | null;
}

export interface BentoBridgeExportRequest {
	contract: BentoBridgeContract;
	sessionId?: string;
	sourcePath?: string | null;
	projectPath?: string | null;
	outputPath?: string | null;
	format: BentoBridgeExportFormat;
	preset?: 'draft' | 'standard' | 'full';
	useNativeExport?: boolean;
	hidden?: boolean;
	context?: BentoBridgeContext;
}

export interface BentoBridgeExportResponse {
	contract: BentoBridgeContract;
	state: 'exported';
	format: BentoBridgeExportFormat;
	outputPath: string;
	projectPath?: string | null;
}

export interface BentoBridgeHealthResponse {
	ok: true;
	apiVersion: typeof BENTO_BRIDGE_API_VERSION;
	contract: BentoBridgeContract;
	bridgeName: string;
	productName: string;
	ready: boolean;
	uptimeMs?: number;
}

export interface BentoBridgeManifest {
	apiVersion: typeof BENTO_BRIDGE_API_VERSION;
	contract: BentoBridgeContract;
	bridgeName: string;
	productName: string;
	transport: 'http' | 'http2';
	capabilities: {
		recordingModes: BentoBridgeMode[];
		editorModes: BentoBridgeEditorMode[];
		exportFormats: BentoBridgeExportFormat[];
	};
	baseUrl?: string;
}

export interface BentoBridgeErrorPayload {
	code: string;
	message: string;
	details?: unknown;
}

export interface BentoBridgeEnvelope<T> {
	ok: boolean;
	data?: T;
	error?: BentoBridgeErrorPayload;
}

function normalizeBridgeSegment(segment: string): string {
	return segment.replace(/^\/+|\/+$/g, '');
}

export function buildBentoBridgePath(...segments: string[]): string {
	const normalizedSegments = segments
		.map((segment) => normalizeBridgeSegment(segment))
		.filter((segment) => segment.length > 0);

	return [BENTO_BRIDGE_API_PREFIX, ...normalizedSegments].join('/');
}

export const BENTO_BRIDGE_PATHS = {
	health: buildBentoBridgePath('health'),
	manifest: buildBentoBridgePath('manifest'),
	recordings: {
		start: buildBentoBridgePath('recordings', 'start'),
		stop: buildBentoBridgePath('recordings', 'stop'),
	},
	editor: {
		open: buildBentoBridgePath('editor', 'open'),
	},
	exports: {
		create: buildBentoBridgePath('exports'),
	},
} as const;
