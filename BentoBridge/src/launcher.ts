import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensurePackagedRendererServer } from '../../electron/rendererServer.ts';
import type {
	BentoBridgeContext,
	BentoBridgeContract,
	BentoBridgeEditorMode,
	BentoBridgeOpenEditorRequest,
} from './protocol';
import { normalizeUrlBase, resolvePortlessManagedUrl } from './portless';

export interface RecordlyEditorLauncherOptions {
	baseUrl?: string | null;
	packagedRendererRoot?: string | null;
}

function getDefaultPackagedRendererRoot(): string {
	const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
	return path.join(packageRoot, 'dist');
}

async function resolveRendererBaseUrl(options: RecordlyEditorLauncherOptions = {}): Promise<string> {
	if (typeof options.baseUrl === 'string' && options.baseUrl.trim().length > 0) {
		return normalizeUrlBase(options.baseUrl);
	}

	if (typeof process.env.VITE_DEV_SERVER_URL === 'string' && process.env.VITE_DEV_SERVER_URL.trim().length > 0) {
		const backendUrl = normalizeUrlBase(process.env.VITE_DEV_SERVER_URL);
		return (await resolvePortlessManagedUrl(backendUrl)) ?? backendUrl;
	}

	const packagedRendererRoot = options.packagedRendererRoot ?? getDefaultPackagedRendererRoot();

	try {
		const backendUrl = normalizeUrlBase(await ensurePackagedRendererServer(packagedRendererRoot));
		return (await resolvePortlessManagedUrl(backendUrl)) ?? backendUrl;
	} catch {
		return pathToFileURL(path.join(packagedRendererRoot, 'index.html')).toString();
	}
}

function applyContextSearchParams(url: URL, context?: BentoBridgeContext): void {
	if (!context) {
		return;
	}

	if (context.agentId?.trim()) {
		url.searchParams.set('agentId', context.agentId.trim());
	}

	if (context.taskId?.trim()) {
		url.searchParams.set('taskId', context.taskId.trim());
	}

	if (context.triggeredBy?.trim()) {
		url.searchParams.set('triggeredBy', context.triggeredBy.trim());
	}

	if (context.description?.trim()) {
		url.searchParams.set('description', context.description.trim());
	}
}

function applyContractSearchParams(url: URL, contract?: BentoBridgeContract): void {
	if (!contract) {
		return;
	}

	url.searchParams.set('bridgeContractVersion', String(contract.schemaVersion));
	url.searchParams.set('bridgePurpose', contract.purpose);
}

export async function resolveRecordlyEditorUrl(
	request: Pick<BentoBridgeOpenEditorRequest, 'contract' | 'sessionId' | 'sourcePath' | 'projectPath' | 'mode' | 'hidden' | 'context'>,
	options: RecordlyEditorLauncherOptions = {},
): Promise<string> {
	const baseUrl = await resolveRendererBaseUrl(options);
	const url = new URL(baseUrl);
	const mode: BentoBridgeEditorMode = request.mode === 'full' ? 'full' : 'compact';

	url.searchParams.set('windowType', 'editor');
	url.searchParams.set('editorMode', mode);

	if (request.sessionId?.trim()) {
		url.searchParams.set('sessionId', request.sessionId.trim());
	}

	if (request.sourcePath?.trim()) {
		url.searchParams.set('sourcePath', request.sourcePath.trim());
	}

	if (request.projectPath?.trim()) {
		url.searchParams.set('projectPath', request.projectPath.trim());
	}

	if (request.hidden) {
		url.searchParams.set('hidden', '1');
	}

	applyContractSearchParams(url, request.contract);
	applyContextSearchParams(url, request.context);
	return url.toString();
}
