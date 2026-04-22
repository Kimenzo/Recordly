import { afterEach, describe, expect, it } from 'vitest';
import { BENTO_BRIDGE_CONTRACT, BENTO_BRIDGE_PATHS } from './protocol';
import { createBentoBridgeServer } from './server';

describe('BentoBridge server', () => {
	let server: ReturnType<typeof createBentoBridgeServer> | null = null;

	afterEach(async () => {
		if (!server) {
			return;
		}

		await new Promise<void>((resolve, reject) => {
			server!.close((error) => {
				if (error) {
					reject(error);
					return;
				}

				resolve();
			});
		});
		server = null;
	});

	it('serves health and manifest data over JSON', async () => {
		server = createBentoBridgeServer({
			health: () => ({
				ok: true,
				apiVersion: 'v1',
				contract: BENTO_BRIDGE_CONTRACT,
				bridgeName: 'BentoBridge',
				productName: 'Recordly',
				ready: true,
			}),
			manifest: () => ({
				apiVersion: 'v1',
				contract: BENTO_BRIDGE_CONTRACT,
				bridgeName: 'BentoBridge',
				productName: 'Recordly',
				transport: 'http',
				capabilities: {
					recordingModes: ['native', 'ffmpeg'],
					editorModes: ['compact', 'full'],
					exportFormats: ['mp4', 'gif', 'webm'],
				},
			}),
		});

		await new Promise<void>((resolve) => {
			server!.listen(0, '127.0.0.1', () => resolve());
		});

		const address = server.address();
		if (!address || typeof address === 'string') {
			throw new Error('BentoBridge server did not start on a TCP port.');
		}

		const baseUrl = `http://127.0.0.1:${address.port}`;

		const healthResponse = await fetch(`${baseUrl}${BENTO_BRIDGE_PATHS.health}`);
		expect(healthResponse.status).toBe(200);
		const healthPayload = await healthResponse.json();
		expect(healthPayload.ok).toBe(true);
		expect(healthPayload.data.contract).toEqual(BENTO_BRIDGE_CONTRACT);

		const manifestResponse = await fetch(`${baseUrl}${BENTO_BRIDGE_PATHS.manifest}`);
		expect(manifestResponse.status).toBe(200);
		const manifestPayload = await manifestResponse.json();
		expect(manifestPayload.data.bridgeName).toBe('BentoBridge');
		expect(manifestPayload.data.capabilities.exportFormats).toContain('mp4');
		expect(manifestPayload.data.contract).toEqual(BENTO_BRIDGE_CONTRACT);
	});

	it('rejects recording requests that omit the recorder contract', async () => {
		let startRecordingCalled = false;
		server = createBentoBridgeServer(
			{
				health: () => ({
					ok: true,
					apiVersion: 'v1',
					contract: BENTO_BRIDGE_CONTRACT,
					bridgeName: 'BentoBridge',
					productName: 'Recordly',
					ready: true,
				}),
				manifest: () => ({
					apiVersion: 'v1',
					contract: BENTO_BRIDGE_CONTRACT,
					bridgeName: 'BentoBridge',
					productName: 'Recordly',
					transport: 'http',
					capabilities: {
						recordingModes: ['native', 'ffmpeg'],
						editorModes: ['compact', 'full'],
						exportFormats: ['mp4', 'gif', 'webm'],
					},
				}),
				startRecording: async () => {
					startRecordingCalled = true;
					return {
						contract: BENTO_BRIDGE_CONTRACT,
						sessionId: 'session-1',
						state: 'recording',
						outputPath: '/tmp/session-1.mp4',
						webcamPath: null,
						mode: 'native',
					};
				},
			},
		);

		await new Promise<void>((resolve) => {
			server!.listen(0, '127.0.0.1', () => resolve());
		});

		const address = server.address();
		if (!address || typeof address === 'string') {
			throw new Error('BentoBridge server did not start on a TCP port.');
		}

		const baseUrl = `http://127.0.0.1:${address.port}`;
		const startResponse = await fetch(`${baseUrl}${BENTO_BRIDGE_PATHS.recordings.start}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				source: { id: 'screen:1', kind: 'display', label: 'Main display' },
				mode: 'native',
			}),
		});

		expect(startResponse.status).toBe(400);
		expect(startRecordingCalled).toBe(false);
	});
});
