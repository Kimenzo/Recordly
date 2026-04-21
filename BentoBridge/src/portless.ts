import fs from 'node:fs';
import http from 'node:http';
import {
	DEFAULT_TLD,
	discoverState,
	findFreePort,
	getDefaultPort,
	isPortListening,
	isProxyRunning,
	resolveStateDir,
	writeLanMarker,
	writeTldFile,
	writeTlsMarker,
} from '../../../portless/packages/portless/src/cli-utils.ts';
import { createProxyServer } from '../../../portless/packages/portless/src/proxy.ts';
import { FILE_MODE, RouteConflictError, RouteStore } from '../../../portless/packages/portless/src/routes.ts';
import { fixOwnership, formatUrl, parseHostname } from '../../../portless/packages/portless/src/utils.ts';

export const DEFAULT_PORTLESS_ROUTE_NAME = 'recordly';

export interface PortlessStateSnapshot {
	dir: string;
	port: number;
	tls: boolean;
	tld: string;
}

interface EmbeddedPortlessDaemonHandle extends PortlessStateSnapshot {
	hostname: string;
	store: RouteStore;
	server: http.Server;
}

let embeddedDaemon: EmbeddedPortlessDaemonHandle | null = null;
let embeddedDaemonStartPromise: Promise<EmbeddedPortlessDaemonHandle> | null = null;

export function normalizeUrlBase(value: string): string {
	return value.replace(/\/+$/g, '');
}

export function resolvePortlessPublicUrl(): string | null {
	const value = process.env.PORTLESS_URL;
	if (typeof value !== 'string') {
		return null;
	}

	const trimmed = value.trim();
	if (!trimmed) {
		return null;
	}

	return normalizeUrlBase(trimmed);
}

function getBackendPort(baseUrl: string): number | null {
	let parsed: URL;
	try {
		parsed = new URL(baseUrl);
	} catch {
		return null;
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return null;
	}

	const fallbackPort = parsed.protocol === 'https:' ? 443 : 80;
	const port = parsed.port ? Number(parsed.port) : fallbackPort;
	return Number.isFinite(port) && port > 0 ? port : null;
}

async function chooseEmbeddedProxyPort(): Promise<number> {
	const preferredPort = getDefaultPort();
	if (preferredPort >= 1024 && !(await isPortListening(preferredPort))) {
		return preferredPort;
	}

	return findFreePort(1355, 4999);
}

function createDaemonState(proxyPort: number): EmbeddedPortlessDaemonHandle {
	const stateDir = resolveStateDir(proxyPort);
	const store = new RouteStore(stateDir, {
		onWarning: (message) => console.warn(message),
	});
	const hostname = parseHostname(DEFAULT_PORTLESS_ROUTE_NAME, DEFAULT_TLD);
	const server = createProxyServer({
		getRoutes: () => store.loadRoutes(),
		proxyPort,
		tld: DEFAULT_TLD,
		strict: true,
		onError: (message) => console.error(message),
	});

	return {
		dir: stateDir,
		port: proxyPort,
		tls: false,
		tld: DEFAULT_TLD,
		hostname,
		store,
		server,
	};
}

async function writeDaemonState(handle: EmbeddedPortlessDaemonHandle): Promise<void> {
	handle.store.ensureDir();
	fs.writeFileSync(handle.store.getRoutesPath(), '[]', { mode: FILE_MODE });
	fs.writeFileSync(handle.store.pidPath, String(process.pid), { mode: FILE_MODE });
	fs.writeFileSync(handle.store.portFilePath, String(handle.port), { mode: FILE_MODE });
	writeTlsMarker(handle.dir, handle.tls);
	writeTldFile(handle.dir, handle.tld);
	writeLanMarker(handle.dir, null);
	fixOwnership(handle.dir, handle.store.getRoutesPath(), handle.store.pidPath, handle.store.portFilePath);
}

async function startEmbeddedPortlessDaemon(): Promise<EmbeddedPortlessDaemonHandle> {
	if (embeddedDaemon) {
		return embeddedDaemon;
	}

	if (embeddedDaemonStartPromise) {
		return embeddedDaemonStartPromise;
	}

	embeddedDaemonStartPromise = (async () => {
		const proxyPort = await chooseEmbeddedProxyPort();
		const handle = createDaemonState(proxyPort);

		await new Promise<void>((resolve, reject) => {
			handle.server.once('error', reject);
			handle.server.listen(handle.port, '127.0.0.1', () => resolve());
		});

		await writeDaemonState(handle);
		embeddedDaemon = handle;
		return handle;
	})().finally(() => {
		embeddedDaemonStartPromise = null;
	});

	return embeddedDaemonStartPromise;
}

function registerRouteOnState(
	state: PortlessStateSnapshot,
	backendPort: number,
	routeName: string,
	options: {
		force?: boolean;
		pid?: number;
	} = {},
): string | null {
	const hostname = parseHostname(routeName, state.tld);
	const store = new RouteStore(state.dir, {
		onWarning: (message) => console.warn(message),
	});

	try {
		store.addRoute(hostname, backendPort, options.pid ?? process.pid, options.force ?? false);
	} catch (error) {
		if (error instanceof RouteConflictError) {
			return null;
		}

		throw error;
	}

	return formatUrl(hostname, state.port, state.tls);
}

export async function closeEmbeddedPortlessDaemon(): Promise<void> {
	const handle = embeddedDaemon;
	if (!handle) {
		return;
	}

	embeddedDaemon = null;
	await new Promise<void>((resolve) => handle.server.close(() => resolve()));
	try {
		handle.store.removeRoute(handle.hostname);
	} catch {
		// Ignore cleanup failures; the state directory may already be gone.
	}
	for (const filePath of [handle.store.pidPath, handle.store.portFilePath]) {
		try {
			fs.unlinkSync(filePath);
		} catch {
			// Ignore cleanup failures.
		}
	}
	writeTlsMarker(handle.dir, false);
	writeTldFile(handle.dir, DEFAULT_TLD);
	writeLanMarker(handle.dir, null);
}

export async function resolvePortlessManagedUrl(
	backendUrl: string,
	options: {
		routeName?: string;
		pid?: number;
		force?: boolean;
	} = {},
): Promise<string | null> {
	const envUrl = resolvePortlessPublicUrl();
	if (envUrl) {
		return envUrl;
	}

	const backendPort = getBackendPort(backendUrl);
	if (!backendPort) {
		return null;
	}

	const routeName = options.routeName ?? DEFAULT_PORTLESS_ROUTE_NAME;

	if (embeddedDaemon) {
		return registerRouteOnState(embeddedDaemon, backendPort, routeName, {
			force: options.force,
			pid: options.pid,
		});
	}

	const state = await discoverState().catch(() => null);
	if (state && (await isProxyRunning(state.port, state.tls))) {
		return registerRouteOnState(state, backendPort, routeName, {
			force: options.force,
			pid: options.pid,
		});
	}

	const daemon = await startEmbeddedPortlessDaemon();
	return registerRouteOnState(daemon, backendPort, routeName, {
		force: true,
		pid: options.pid,
	});
}