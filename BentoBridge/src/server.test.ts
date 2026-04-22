import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BENTO_BRIDGE_CONTRACT } from './protocol';
import { startBentoBridgeServer } from './server';

describe('BentoBridge server', () => {
	let cleanup: (() => Promise<void>) | null = null;
	let cleanupArtifacts: (() => Promise<void>) | null = null;

	afterEach(async () => {
		if (cleanup) {
			await cleanup();
			cleanup = null;
		}

		if (cleanupArtifacts) {
			await cleanupArtifacts();
			cleanupArtifacts = null;
		}
	});

	it('serves health, manifest, and recording flows', async () => {
		const artifactsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'recordly-bentobridge-'));
		cleanupArtifacts = async () => {
			await fs.rm(artifactsRoot, { recursive: true, force: true });
		};

		const handle = await startBentoBridgeServer({
			baseUrl: 'http://127.0.0.1:43210',
			artifactsRoot,
		});
		cleanup = handle.close;

		const healthResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/health`);
		expect(healthResponse.status).toBe(200);
		const healthBody = await healthResponse.json();
		expect(healthBody.ok).toBe(true);
		expect(healthBody.data.bridgeName).toBe('BentoBridge');
		expect(healthBody.data.contract).toEqual(BENTO_BRIDGE_CONTRACT);

		const manifestResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/manifest`);
		const manifestBody = await manifestResponse.json();
		expect(manifestBody.data.capabilities.recordingModes).toContain('native');
		expect(manifestBody.data.contract).toEqual(BENTO_BRIDGE_CONTRACT);

		const startResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/recordings/start`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				contract: BENTO_BRIDGE_CONTRACT,
				source: { id: 'screen:1', kind: 'display', label: 'Main display' },
				mode: 'native',
				captureMicrophone: true,
			}),
		});
		expect(startResponse.status).toBe(200);
		const startBody = await startResponse.json();
		expect(startBody.data.sessionId).toMatch(/^[0-9a-f-]{36}$/i);

		const sessionId = startBody.data.sessionId as string;
		const stopResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/recordings/stop`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ contract: BENTO_BRIDGE_CONTRACT, sessionId }),
		});
		expect(stopResponse.status).toBe(200);
		const stopBody = await stopResponse.json();
		expect(stopBody.data.state).toBe('saved');
		expect(stopBody.data.projectPath).toContain('.recordly-session.json');
		await expect(fs.access(stopBody.data.projectPath)).resolves.toBeUndefined();

		const exportResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/exports`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				contract: BENTO_BRIDGE_CONTRACT,
				sessionId,
				format: 'mp4',
			}),
		});
		expect(exportResponse.status).toBe(200);
		const exportBody = await exportResponse.json();
		expect(exportBody.data.outputPath).toContain('.mp4');
	});

	it('rejects bridge requests that omit the recorder contract', async () => {
		const handle = await startBentoBridgeServer({
			baseUrl: 'http://127.0.0.1:43213',
		});
		cleanup = handle.close;

		const editorResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/editor/open`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				sessionId: 'session-123',
				projectPath: '/tmp/session-123.recordly',
				mode: 'full',
			}),
		});

		expect(editorResponse.status).toBe(400);
		const payload = await editorResponse.json();
		expect(payload.ok).toBe(false);
		expect(String(payload.error?.message || '')).toContain('Unsupported bridge contract');
	});

	it('protects mutating routes with an auth token', async () => {
		const handle = await startBentoBridgeServer({
			baseUrl: 'http://127.0.0.1:43211',
			authToken: 'secret-token',
		});
		cleanup = handle.close;

		const forbiddenResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/recordings/start`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				source: { id: 'screen:1', kind: 'display', label: 'Main display' },
				mode: 'native',
			}),
		});
		expect(forbiddenResponse.status).toBe(401);

		const allowedResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/recordings/start`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: 'Bearer secret-token',
			},
			body: JSON.stringify({
				contract: BENTO_BRIDGE_CONTRACT,
				source: { id: 'window:1', kind: 'window', label: 'Editor window' },
				mode: 'ffmpeg',
			}),
		});
		expect(allowedResponse.status).toBe(200);
		const allowedBody = await allowedResponse.json();
		expect(allowedBody.data.state).toBe('queued');
	});

	it('returns a useful editor url', async () => {
		const handle = await startBentoBridgeServer({
			baseUrl: 'http://127.0.0.1:43212',
			editorBaseUrl: 'http://127.0.0.1:7777',
		});
		cleanup = handle.close;

		const editorResponse = await fetch(`${handle.baseUrl}/api/recordly/v1/editor/open`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				contract: BENTO_BRIDGE_CONTRACT,
				sessionId: 'session-123',
				projectPath: '/tmp/session-123.recordly',
				mode: 'full',
				hidden: true,
			}),
		});
		const editorBody = await editorResponse.json();
		expect(editorBody.data.url).toContain('http://127.0.0.1:7777/');
		expect(editorBody.data.url).toContain('windowType=editor');
		expect(editorBody.data.url).toContain('editorMode=full');
		expect(editorBody.data.url).toContain('sessionId=session-123');
		expect(editorBody.data.url).toContain('projectPath=%2Ftmp%2Fsession-123.recordly');
		expect(editorBody.data.url).toContain('hidden=1');
		expect(editorBody.data.url).toContain('bridgeContractVersion=1');
		expect(editorBody.data.url).toContain('bridgePurpose=recorder');
	});
});
