import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolvePortlessManagedUrl } from './portless';

describe('Portless route integration', () => {
	let cleanup: (() => Promise<void>) | null = null;

	afterEach(async () => {
		if (cleanup) {
			await cleanup();
			cleanup = null;
		}
	});

	it('registers a backend route when the proxy is reachable', async () => {
		const originalStateDir = process.env.PORTLESS_STATE_DIR;
		const originalPortlessUrl = process.env.PORTLESS_URL;
		const originalDevServerUrl = process.env.VITE_DEV_SERVER_URL;
		const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'recordly-portless-state-'));
		const routesPath = path.join(stateDir, 'routes.json');
		const proxyPort = await new Promise<number>((resolve, reject) => {
			const server = http.createServer((request, response) => {
				response.setHeader('X-Portless', '1');
				if (request.method === 'HEAD') {
					response.statusCode = 200;
					response.end();
					return;
				}

				response.statusCode = 200;
				response.end('ok');
			});

			server.once('error', reject);
			server.listen(0, '127.0.0.1', () => {
				const address = server.address();
				if (!address || typeof address === 'string') {
					reject(new Error('Portless test proxy did not expose a TCP port.'));
					return;
				}

				cleanup = async () => {
					await new Promise<void>((resolve) => server.close(() => resolve()));
					if (typeof originalStateDir === 'string') {
						process.env.PORTLESS_STATE_DIR = originalStateDir;
					} else {
						delete process.env.PORTLESS_STATE_DIR;
					}

					if (typeof originalPortlessUrl === 'string') {
						process.env.PORTLESS_URL = originalPortlessUrl;
					} else {
						delete process.env.PORTLESS_URL;
					}

					if (typeof originalDevServerUrl === 'string') {
						process.env.VITE_DEV_SERVER_URL = originalDevServerUrl;
					} else {
						delete process.env.VITE_DEV_SERVER_URL;
					}

					await fs.rm(stateDir, { recursive: true, force: true });
				};

				resolve(address.port);
			});
		});

		await fs.writeFile(path.join(stateDir, 'proxy.port'), String(proxyPort), 'utf-8');
		await fs.writeFile(path.join(stateDir, 'proxy.tld'), 'localhost', 'utf-8');

		process.env.PORTLESS_STATE_DIR = stateDir;
		delete process.env.PORTLESS_URL;
		delete process.env.VITE_DEV_SERVER_URL;

		const publicUrl = await resolvePortlessManagedUrl('http://127.0.0.1:5173/', {
			routeName: 'recordly',
		});

		expect(publicUrl).toBe(`http://recordly.localhost:${proxyPort}`);

		const routes = JSON.parse(await fs.readFile(routesPath, 'utf-8')) as Array<{
			hostname: string;
			port: number;
			pid: number;
		}>;

		expect(routes).toContainEqual(
			expect.objectContaining({
				hostname: 'recordly.localhost',
				port: 5173,
				pid: process.pid,
			}),
		);
	});
});