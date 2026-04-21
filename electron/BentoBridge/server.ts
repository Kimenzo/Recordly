import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { URL } from 'node:url';
import {
	BENTO_BRIDGE_API_VERSION,
	BENTO_BRIDGE_PATHS,
	type BentoBridgeEnvelope,
	type BentoBridgeErrorPayload,
	type BentoBridgeExportRequest,
	type BentoBridgeExportResponse,
	type BentoBridgeHealthResponse,
	type BentoBridgeManifest,
	type BentoBridgeOpenEditorRequest,
	type BentoBridgeOpenEditorResponse,
	type BentoBridgeStartRecordingRequest,
	type BentoBridgeStartRecordingResponse,
	type BentoBridgeStopRecordingRequest,
	type BentoBridgeStopRecordingResponse,
} from './protocol';

type MaybePromise<T> = T | Promise<T>;

export interface BentoBridgeHandlers {
	health?: () => MaybePromise<BentoBridgeHealthResponse>;
	manifest?: () => MaybePromise<BentoBridgeManifest>;
	startRecording?: (request: BentoBridgeStartRecordingRequest) => MaybePromise<BentoBridgeStartRecordingResponse>;
	stopRecording?: (request: BentoBridgeStopRecordingRequest) => MaybePromise<BentoBridgeStopRecordingResponse>;
	openEditor?: (request: BentoBridgeOpenEditorRequest) => MaybePromise<BentoBridgeOpenEditorResponse>;
	exportRecording?: (request: BentoBridgeExportRequest) => MaybePromise<BentoBridgeExportResponse>;
}

export interface BentoBridgeServerOptions {
	authToken?: string;
	bridgeName?: string;
	productName?: string;
}

const DEFAULT_MANIFEST: BentoBridgeManifest = {
	apiVersion: BENTO_BRIDGE_API_VERSION,
	bridgeName: 'BentoBridge',
	productName: 'Recordly',
	transport: 'http',
	capabilities: {
		recordingModes: ['native', 'ffmpeg'],
		editorModes: ['compact', 'full'],
		exportFormats: ['mp4', 'gif', 'webm'],
	},
};

const DEFAULT_HEALTH: BentoBridgeHealthResponse = {
	ok: true,
	apiVersion: BENTO_BRIDGE_API_VERSION,
	bridgeName: DEFAULT_MANIFEST.bridgeName,
	productName: DEFAULT_MANIFEST.productName,
	ready: true,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toErrorPayload(code: string, message: string, details?: unknown): BentoBridgeErrorPayload {
	return { code, message, details };
}

function writeJsonResponse(
	response: ServerResponse,
	statusCode: number,
	payload: BentoBridgeEnvelope<unknown>,
): void {
	response.writeHead(statusCode, { 'Content-Type': 'application/json' });
	response.end(JSON.stringify(payload));
}

function resolveManifest(options: BentoBridgeServerOptions): BentoBridgeManifest {
	return {
		...DEFAULT_MANIFEST,
		bridgeName: options.bridgeName ?? DEFAULT_MANIFEST.bridgeName,
		productName: options.productName ?? DEFAULT_MANIFEST.productName,
	};
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T | null> {
	const chunks: Buffer[] = [];

	for await (const chunk of request) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}

	if (chunks.length === 0) {
		return null;
	}

	const raw = Buffer.concat(chunks).toString('utf-8').trim();
	if (!raw) {
		return null;
	}

	return JSON.parse(raw) as T;
}

function isAuthorized(request: IncomingMessage, authToken?: string): boolean {
	if (!authToken) {
		return true;
	}

	return request.headers.authorization === `Bearer ${authToken}`;
}

function getRequestUrl(request: IncomingMessage): URL {
	return new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
}

function ensureRouteMethod(request: IncomingMessage, method: string): boolean {
	return (request.method ?? 'GET').toUpperCase() === method;
}

async function handleRequest(
	request: IncomingMessage,
	response: ServerResponse,
	handlers: BentoBridgeHandlers,
	options: BentoBridgeServerOptions,
): Promise<void> {
	if (!isAuthorized(request, options.authToken)) {
		writeJsonResponse(response, 401, {
			ok: false,
			error: toErrorPayload('unauthorized', 'Invalid Bento bridge authorization token.'),
		});
		return;
	}

	const url = getRequestUrl(request);
	const manifest = resolveManifest(options);

	if (ensureRouteMethod(request, 'GET') && url.pathname === BENTO_BRIDGE_PATHS.health) {
		const health = handlers.health ? await handlers.health() : DEFAULT_HEALTH;
		writeJsonResponse(response, 200, { ok: true, data: health });
		return;
	}

	if (ensureRouteMethod(request, 'GET') && url.pathname === BENTO_BRIDGE_PATHS.manifest) {
		const resolvedManifest = handlers.manifest ? await handlers.manifest() : manifest;
		writeJsonResponse(response, 200, { ok: true, data: resolvedManifest });
		return;
	}

	if (ensureRouteMethod(request, 'POST') && url.pathname === BENTO_BRIDGE_PATHS.recordings.start) {
		const body = await readJsonBody<BentoBridgeStartRecordingRequest>(request);
		if (!isPlainObject(body) || !isPlainObject(body.source) || typeof body.source.id !== 'string') {
			writeJsonResponse(response, 400, {
				ok: false,
				error: toErrorPayload('invalid_request', 'A valid recording source is required.'),
			});
			return;
		}

		if (typeof body.mode !== 'string') {
			writeJsonResponse(response, 400, {
				ok: false,
				error: toErrorPayload('invalid_request', 'A recording mode is required.'),
			});
			return;
		}

		if (!handlers.startRecording) {
			writeJsonResponse(response, 501, {
				ok: false,
				error: toErrorPayload('not_implemented', 'Recording has not been wired into BentoBridge yet.'),
			});
			return;
		}

		const data = await handlers.startRecording(body);
		writeJsonResponse(response, 200, { ok: true, data });
		return;
	}

	if (ensureRouteMethod(request, 'POST') && url.pathname === BENTO_BRIDGE_PATHS.recordings.stop) {
		const body = await readJsonBody<BentoBridgeStopRecordingRequest>(request);
		if (!isPlainObject(body) || typeof body.sessionId !== 'string' || body.sessionId.trim().length === 0) {
			writeJsonResponse(response, 400, {
				ok: false,
				error: toErrorPayload('invalid_request', 'A recording sessionId is required.'),
			});
			return;
		}

		if (!handlers.stopRecording) {
			writeJsonResponse(response, 501, {
				ok: false,
				error: toErrorPayload('not_implemented', 'Stop recording has not been wired into BentoBridge yet.'),
			});
			return;
		}

		const data = await handlers.stopRecording(body);
		writeJsonResponse(response, 200, { ok: true, data });
		return;
	}

	if (ensureRouteMethod(request, 'POST') && url.pathname === BENTO_BRIDGE_PATHS.editor.open) {
		const body = await readJsonBody<BentoBridgeOpenEditorRequest>(request);
		if (!isPlainObject(body)) {
			writeJsonResponse(response, 400, {
				ok: false,
				error: toErrorPayload('invalid_request', 'An editor request body is required.'),
			});
			return;
		}

		if (!handlers.openEditor) {
			writeJsonResponse(response, 501, {
				ok: false,
				error: toErrorPayload('not_implemented', 'Open editor has not been wired into BentoBridge yet.'),
			});
			return;
		}

		const data = await handlers.openEditor(body);
		writeJsonResponse(response, 200, { ok: true, data });
		return;
	}

	if (ensureRouteMethod(request, 'POST') && url.pathname === BENTO_BRIDGE_PATHS.exports.create) {
		const body = await readJsonBody<BentoBridgeExportRequest>(request);
		if (!isPlainObject(body) || typeof body.format !== 'string') {
			writeJsonResponse(response, 400, {
				ok: false,
				error: toErrorPayload('invalid_request', 'A valid export format is required.'),
			});
			return;
		}

		if (!handlers.exportRecording) {
			writeJsonResponse(response, 501, {
				ok: false,
				error: toErrorPayload('not_implemented', 'Export has not been wired into BentoBridge yet.'),
			});
			return;
		}

		const data = await handlers.exportRecording(body);
		writeJsonResponse(response, 200, { ok: true, data });
		return;
	}

	writeJsonResponse(response, 404, {
		ok: false,
		error: toErrorPayload('not_found', `No BentoBridge route matched ${request.method ?? 'GET'} ${url.pathname}.`),
	});
}

export function createBentoBridgeServer(
	handlers: BentoBridgeHandlers = {},
	options: BentoBridgeServerOptions = {},
): Server {
	return createServer((request, response) => {
		void handleRequest(request, response, handlers, options);
	});
}