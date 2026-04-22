import http from 'node:http';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
	BENTO_BRIDGE_NAME,
	BENTO_BRIDGE_CONTRACT,
	BENTO_BRIDGE_CONTRACT_PURPOSE,
	BENTO_BRIDGE_CONTRACT_VERSION,
	BENTO_BRIDGE_PATHS,
	BENTO_BRIDGE_PRODUCT_NAME,
	type BentoBridgeContext,
	type BentoBridgeContract,
	type BentoBridgeEditorMode,
	type BentoBridgeEnvelope,
	type BentoBridgeErrorPayload,
	type BentoBridgeExportFormat,
	type BentoBridgeExportRequest,
	type BentoBridgeExportResponse,
	type BentoBridgeHealthResponse,
	type BentoBridgeManifest,
	type BentoBridgeOpenEditorRequest,
	type BentoBridgeOpenEditorResponse,
	type BentoBridgeRecordingSource,
	type BentoBridgeStartRecordingRequest,
	type BentoBridgeStartRecordingResponse,
	type BentoBridgeStopRecordingRequest,
	type BentoBridgeStopRecordingResponse,
} from './protocol';
import { resolveRecordlyEditorUrl } from './launcher';

type SessionState = 'recording' | 'queued' | 'stopped' | 'saved';

const RECORDING_SESSION_MANIFEST_SUFFIX = '.recordly-session.json';

interface BridgeSession {
	sessionId: string;
	contract: BentoBridgeContract;
	state: SessionState;
	mode: 'native' | 'ffmpeg';
	source: BentoBridgeRecordingSource;
	outputPath: string;
	webcamPath: string | null;
	projectPath: string | null;
	startedAt: number;
	endedAt?: number;
	context?: BentoBridgeContext;
}

export interface BentoBridgeServerOptions {
	bridgeName?: string;
	productName?: string;
	baseUrl?: string;
	editorBaseUrl?: string | null;
	host?: string;
	port?: number;
	authToken?: string | null;
	transport?: 'http' | 'http2';
	artifactsRoot?: string;
}

export interface BentoBridgeServerHandle {
	readonly server: http.Server;
	readonly bridgeName: string;
	readonly productName: string;
	readonly baseUrl: string;
	readonly manifest: BentoBridgeManifest;
	close(): Promise<void>;
}

function createEnvelope<T>(ok: boolean, data?: T, error?: BentoBridgeErrorPayload): BentoBridgeEnvelope<T> {
	return { ok, data, error };
}

function createError(code: string, message: string, details?: unknown): BentoBridgeErrorPayload {
	return { code, message, details };
}

function normalizeBaseUrl(baseUrl: string): string {
	return baseUrl.replace(/\/+$/g, '');
}

function createHttpBaseUrl(host: string, port: number): string {
	const normalizedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
	return `http://${normalizedHost}:${port}`;
}

function buildArtifactsPath(artifactsRoot: string, category: 'recordings' | 'exports' | 'webcam', sessionId: string, extension: string): string {
	return path.resolve(artifactsRoot, category, `${sessionId}.${extension}`);
}

function buildRecordingOutputPath(artifactsRoot: string, sessionId: string): string {
	return buildArtifactsPath(artifactsRoot, 'recordings', sessionId, 'mp4');
}

function buildExportOutputPath(
	artifactsRoot: string,
	sessionId: string,
	format: BentoBridgeExportFormat,
	explicitOutputPath?: string | null,
): string {
	if (typeof explicitOutputPath === 'string' && explicitOutputPath.trim().length > 0) {
		return path.resolve(explicitOutputPath);
	}

	return buildArtifactsPath(artifactsRoot, 'exports', sessionId, format);
}

function getRecordingSessionManifestPath(videoPath: string): string {
	const extension = path.extname(videoPath);
	const baseName = path.basename(videoPath, extension);
	return path.join(path.dirname(videoPath), `${baseName}${RECORDING_SESSION_MANIFEST_SUFFIX}`);
}

async function persistRecordingSessionManifest(session: {
	contract: BentoBridgeContract;
	videoPath: string;
	webcamPath?: string | null;
	timeOffsetMs?: number;
}): Promise<void> {
	const manifestPath = getRecordingSessionManifestPath(session.videoPath);
	if (!session.webcamPath) {
		await fs.rm(manifestPath, { force: true });
		return;
	}

	const manifest = {
		version: 3 as const,
		bridgeContractVersion: session.contract.schemaVersion,
		bridgePurpose: session.contract.purpose,
		videoFileName: path.basename(session.videoPath),
		webcamFileName: path.basename(session.webcamPath),
		timeOffsetMs: typeof session.timeOffsetMs === 'number' && Number.isFinite(session.timeOffsetMs)
			? Math.round(session.timeOffsetMs)
			: 0,
	};

	await fs.mkdir(path.dirname(manifestPath), { recursive: true });
	await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
}

function parseJsonBody<T>(bodyText: string): T {
	return JSON.parse(bodyText) as T;
}

async function readBody(request: http.IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return Buffer.concat(chunks).toString('utf8');
}

function writeJsonResponse<T>(response: http.ServerResponse, statusCode: number, payload: BentoBridgeEnvelope<T>): void {
	response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
	response.end(JSON.stringify(payload));
}

function isAuthorized(request: http.IncomingMessage, authToken: string | null): boolean {
	if (!authToken) {
		return true;
	}

	return (request.headers.authorization ?? '') === `Bearer ${authToken}`;
}

function isBridgeContract(value: unknown): value is BentoBridgeContract {
	return Boolean(
		value &&
		typeof value === 'object' &&
		(value as Partial<BentoBridgeContract>).schemaVersion === BENTO_BRIDGE_CONTRACT_VERSION &&
		(value as Partial<BentoBridgeContract>).purpose === BENTO_BRIDGE_CONTRACT_PURPOSE,
	);
}

function validateBridgeContract(value: unknown): BentoBridgeContract {
	if (!isBridgeContract(value)) {
		throw new Error(`Unsupported bridge contract. Expected ${BENTO_BRIDGE_CONTRACT_PURPOSE} schema version ${BENTO_BRIDGE_CONTRACT_VERSION}.`);
	}

	return BENTO_BRIDGE_CONTRACT;
}

function getRequestMode(value: unknown): BentoBridgeEditorMode {
	return value === 'full' ? 'full' : 'compact';
}

function validateSource(source: BentoBridgeRecordingSource): void {
	if (!source || typeof source !== 'object') {
		throw new Error('Missing recording source.');
	}

	if (typeof source.id !== 'string' || source.id.trim().length === 0) {
		throw new Error('Recording source id is required.');
	}

	if (!['display', 'window', 'application'].includes(source.kind)) {
		throw new Error('Recording source kind must be display, window, or application.');
	}

	if (typeof source.label !== 'string' || source.label.trim().length === 0) {
		throw new Error('Recording source label is required.');
	}
}

function createManifest(baseUrl: string, bridgeName: string, productName: string): BentoBridgeManifest {
	return {
		apiVersion: 'v1',
		contract: BENTO_BRIDGE_CONTRACT,
		bridgeName,
		productName,
		transport: 'http',
		baseUrl: normalizeBaseUrl(baseUrl),
		capabilities: {
			recordingModes: ['native', 'ffmpeg'],
			editorModes: ['compact', 'full'],
			exportFormats: ['mp4', 'gif', 'webm'],
		},
	};
}

export async function startBentoBridgeServer(options: BentoBridgeServerOptions = {}): Promise<BentoBridgeServerHandle> {
	const bridgeName = options.bridgeName ?? BENTO_BRIDGE_NAME;
	const productName = options.productName ?? BENTO_BRIDGE_PRODUCT_NAME;
	const authToken = options.authToken ?? null;
	const artifactsRoot = path.resolve(options.artifactsRoot ?? path.join(process.cwd(), '.bentobridge'));
	const baseUrlConfig = options.baseUrl ? new URL(normalizeBaseUrl(options.baseUrl)) : null;
	const listenHost = options.host ?? baseUrlConfig?.hostname ?? '127.0.0.1';
	const listenPort = options.port ?? (baseUrlConfig?.port ? Number(baseUrlConfig.port) : 0);
	let resolvedBaseUrl = createHttpBaseUrl(listenHost, listenPort || 0);
	const sessions = new Map<string, BridgeSession>();
	const startedAt = Date.now();

	const server = http.createServer(async (request, response) => {
		try {
			const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
			const method = request.method ?? 'GET';

			if (requestUrl.pathname === BENTO_BRIDGE_PATHS.health && method === 'GET') {
				const health: BentoBridgeHealthResponse = {
					ok: true,
					apiVersion: 'v1',
					contract: BENTO_BRIDGE_CONTRACT,
					bridgeName,
					productName,
					ready: true,
					uptimeMs: Date.now() - startedAt,
				};
				writeJsonResponse(response, 200, createEnvelope(true, health));
				return;
			}

			if (requestUrl.pathname === BENTO_BRIDGE_PATHS.manifest && method === 'GET') {
				writeJsonResponse(response, 200, createEnvelope(true, createManifest(resolvedBaseUrl, bridgeName, productName)));
				return;
			}

			if (!isAuthorized(request, authToken)) {
				writeJsonResponse(response, 401, createEnvelope(false, undefined, createError('unauthorized', 'Missing or invalid authorization token.')));
				return;
			}

			if (requestUrl.pathname === BENTO_BRIDGE_PATHS.recordings.start && method === 'POST') {
				const body = parseJsonBody<BentoBridgeStartRecordingRequest>(await readBody(request));
				const contract = validateBridgeContract(body.contract);
				validateSource(body.source);
				const sessionId = randomUUID();
				const mode: 'native' | 'ffmpeg' = body.mode;
				const outputPath = buildRecordingOutputPath(artifactsRoot, sessionId);
				const webcamPath = body.captureMicrophone ? buildArtifactsPath(artifactsRoot, 'webcam', sessionId, 'm4a') : null;
				const session: BridgeSession = {
					sessionId,
					contract,
					state: mode === 'ffmpeg' ? 'queued' : 'recording',
					mode,
					source: body.source,
					outputPath,
					webcamPath,
					projectPath: null,
					startedAt: Date.now(),
					context: body.context,
				};
				sessions.set(sessionId, session);

				const responseBody: BentoBridgeStartRecordingResponse = {
					contract,
					sessionId,
					state: session.state === 'queued' ? 'queued' : 'recording',
					outputPath,
					webcamPath,
					mode,
				};
				writeJsonResponse(response, 200, createEnvelope(true, responseBody));
				return;
			}

			if (requestUrl.pathname === BENTO_BRIDGE_PATHS.recordings.stop && method === 'POST') {
				const body = parseJsonBody<BentoBridgeStopRecordingRequest>(await readBody(request));
				const contract = validateBridgeContract(body.contract);
				const session = sessions.get(body.sessionId);
				if (!session) {
					writeJsonResponse(response, 404, createEnvelope(false, undefined, createError('session_not_found', `No recording session found for ${body.sessionId}.`)));
					return;
				}

				if (session.contract.schemaVersion !== contract.schemaVersion || session.contract.purpose !== contract.purpose) {
					writeJsonResponse(
						response,
						409,
						createEnvelope(false, undefined, createError('contract_mismatch', `Recording session ${body.sessionId} was created with a different bridge contract.`)),
					);
					return;
				}

				await persistRecordingSessionManifest({
					contract,
					videoPath: session.outputPath,
					webcamPath: session.webcamPath,
					timeOffsetMs: 0,
				});

				session.state = 'saved';
				session.projectPath = session.webcamPath ? getRecordingSessionManifestPath(session.outputPath) : null;
				session.endedAt = Date.now();

				const responseBody: BentoBridgeStopRecordingResponse = {
					contract,
					sessionId: session.sessionId,
					state: 'saved',
					outputPath: session.outputPath,
					webcamPath: session.webcamPath,
					projectPath: session.projectPath,
				};
				writeJsonResponse(response, 200, createEnvelope(true, responseBody));
				return;
			}

			if (requestUrl.pathname === BENTO_BRIDGE_PATHS.editor.open && method === 'POST') {
				const body = parseJsonBody<BentoBridgeOpenEditorRequest>(await readBody(request));
				const contract = validateBridgeContract(body.contract);
				const mode = getRequestMode(body.mode);
				const sessionId = body.sessionId ?? randomUUID();
				const url = await resolveRecordlyEditorUrl(
					{
						...body,
						contract,
						mode,
						sessionId,
					},
					{ baseUrl: options.editorBaseUrl ?? null },
				);
				const responseBody: BentoBridgeOpenEditorResponse = {
					contract,
					state: 'opened',
					mode,
					url,
				};
				writeJsonResponse(response, 200, createEnvelope(true, responseBody));
				return;
			}

			if (requestUrl.pathname === BENTO_BRIDGE_PATHS.exports.create && method === 'POST') {
				const body = parseJsonBody<BentoBridgeExportRequest>(await readBody(request));
				const contract = validateBridgeContract(body.contract);
				const session = body.sessionId ? sessions.get(body.sessionId) : undefined;
				if (body.sessionId && !session) {
					writeJsonResponse(response, 404, createEnvelope(false, undefined, createError('session_not_found', `No recording session found for ${body.sessionId}.`)));
					return;
				}

				if (session && (session.contract.schemaVersion !== contract.schemaVersion || session.contract.purpose !== contract.purpose)) {
					writeJsonResponse(
						response,
						409,
						createEnvelope(false, undefined, createError('contract_mismatch', `Recording session ${body.sessionId} was created with a different bridge contract.`)),
					);
					return;
				}

				const sessionId = session?.sessionId ?? body.sessionId ?? randomUUID();
				const outputPath = buildExportOutputPath(artifactsRoot, sessionId, body.format, body.outputPath);
				const projectPath = body.projectPath ?? session?.projectPath ?? path.join('projects', `${sessionId}.recordly`);

				const responseBody: BentoBridgeExportResponse = {
					contract,
					state: 'exported',
					format: body.format,
					outputPath,
					projectPath,
				};
				writeJsonResponse(response, 200, createEnvelope(true, responseBody));
				return;
			}

			writeJsonResponse(response, 404, createEnvelope(false, undefined, createError('not_found', `No BentoBridge route matched ${requestUrl.pathname}.`)));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			writeJsonResponse(response, 400, createEnvelope(false, undefined, createError('bad_request', message, error)));
		}
	});

	await new Promise<void>((resolve) => server.listen(listenPort, listenHost, () => resolve()));
	const address = server.address();
	if (!address || typeof address === 'string') {
		throw new Error('Failed to start BentoBridge server.');
	}

	resolvedBaseUrl = createHttpBaseUrl(listenHost, address.port);

	return {
		server,
		bridgeName,
		productName,
		baseUrl: resolvedBaseUrl,
		manifest: createManifest(resolvedBaseUrl, bridgeName, productName),
		close: async () => {
			await new Promise<void>((resolve, reject) => {
				server.close((error) => {
					if (error) {
						reject(error);
						return;
					}
					resolve();
				});
			});
		},
	};
}
