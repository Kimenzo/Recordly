import { afterEach, describe, expect, it } from 'vitest';
import { createBentoBridgeServer } from './server';
import { BENTO_BRIDGE_PATHS } from './protocol';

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
				bridgeName: 'BentoBridge',
				productName: 'Recordly',
				ready: true,
			}),
			manifest: () => ({
				apiVersion: 'v1',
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

		const manifestResponse = await fetch(`${baseUrl}${BENTO_BRIDGE_PATHS.manifest}`);
		expect(manifestResponse.status).toBe(200);
		const manifestPayload = await manifestResponse.json();
		expect(manifestPayload.data.bridgeName).toBe('BentoBridge');
		expect(manifestPayload.data.capabilities.exportFormats).toContain('mp4');
	});
});