import { afterEach, describe, expect, it, vi } from 'vitest';
import { BENTO_BRIDGE_CONTRACT } from './protocol';
import { resolveRecordlyEditorUrl } from './launcher';

const portlessMocks = vi.hoisted(() => ({
	resolvePortlessManagedUrl: vi.fn(),
}));

vi.mock('./portless', async () => {
	const actual = await vi.importActual<typeof import('./portless')>('./portless');
	return {
		...actual,
		resolvePortlessManagedUrl: portlessMocks.resolvePortlessManagedUrl,
	};
});

describe('resolveRecordlyEditorUrl', () => {
	const originalDevServerUrl = process.env.VITE_DEV_SERVER_URL;
	const originalPortlessUrl = process.env.PORTLESS_URL;

	function restoreEnvironment() {
		if (typeof originalDevServerUrl === 'string') {
			process.env.VITE_DEV_SERVER_URL = originalDevServerUrl;
		} else {
			delete process.env.VITE_DEV_SERVER_URL;
		}

		if (typeof originalPortlessUrl === 'string') {
			process.env.PORTLESS_URL = originalPortlessUrl;
		} else {
			delete process.env.PORTLESS_URL;
		}
	}

	afterEach(() => {
		restoreEnvironment();
		portlessMocks.resolvePortlessManagedUrl.mockReset();
	});

	it('builds an editor url from the provided base url', async () => {
		const url = await resolveRecordlyEditorUrl(
			{
				contract: BENTO_BRIDGE_CONTRACT,
				sessionId: 'session-123',
				sourcePath: '/tmp/source.mp4',
				projectPath: '/tmp/session-123.recordly',
				mode: 'full',
				hidden: true,
				context: {
					agentId: ' agent-7 ',
					taskId: ' task-42 ',
					triggeredBy: ' theo ',
					description: '  launch editor  ',
				},
			},
			{ baseUrl: 'http://127.0.0.1:7777/' },
		);

		const parsed = new URL(url);
		expect(`${parsed.origin}${parsed.pathname}`).toBe('http://127.0.0.1:7777/');
		expect(parsed.searchParams.get('windowType')).toBe('editor');
		expect(parsed.searchParams.get('editorMode')).toBe('full');
		expect(parsed.searchParams.get('sessionId')).toBe('session-123');
		expect(parsed.searchParams.get('sourcePath')).toBe('/tmp/source.mp4');
		expect(parsed.searchParams.get('projectPath')).toBe('/tmp/session-123.recordly');
		expect(parsed.searchParams.get('hidden')).toBe('1');
		expect(parsed.searchParams.get('bridgeContractVersion')).toBe('1');
		expect(parsed.searchParams.get('bridgePurpose')).toBe('recorder');
		expect(parsed.searchParams.get('agentId')).toBe('agent-7');
		expect(parsed.searchParams.get('taskId')).toBe('task-42');
		expect(parsed.searchParams.get('triggeredBy')).toBe('theo');
		expect(parsed.searchParams.get('description')).toBe('launch editor');
	});

	it('prefers the Portless public url when available', async () => {
		portlessMocks.resolvePortlessManagedUrl.mockResolvedValueOnce('https://recordly.localhost/');
		process.env.PORTLESS_URL = 'https://recordly.localhost/';
		process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';

		const url = await resolveRecordlyEditorUrl({
			contract: BENTO_BRIDGE_CONTRACT,
			sessionId: 'session-999',
			projectPath: '/tmp/session-999.recordly',
			mode: 'compact',
		});

		const parsed = new URL(url);
		expect(`${parsed.origin}${parsed.pathname}`).toBe('https://recordly.localhost/');
		expect(parsed.searchParams.get('windowType')).toBe('editor');
		expect(parsed.searchParams.get('editorMode')).toBe('compact');
		expect(parsed.searchParams.get('sessionId')).toBe('session-999');
		expect(parsed.searchParams.get('projectPath')).toBe('/tmp/session-999.recordly');
		expect(parsed.searchParams.get('bridgeContractVersion')).toBe('1');
		expect(parsed.searchParams.get('bridgePurpose')).toBe('recorder');
	});

	it('falls back to the dev server url when Portless is unavailable', async () => {
		process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
		portlessMocks.resolvePortlessManagedUrl.mockResolvedValueOnce(null);

		const url = await resolveRecordlyEditorUrl({
			contract: BENTO_BRIDGE_CONTRACT,
			mode: 'compact',
		});
		const parsed = new URL(url);

		expect(`${parsed.origin}${parsed.pathname}`).toBe('http://localhost:5173/');
		expect(parsed.searchParams.get('windowType')).toBe('editor');
		expect(parsed.searchParams.get('editorMode')).toBe('compact');
		expect(parsed.searchParams.get('bridgeContractVersion')).toBe('1');
		expect(parsed.searchParams.get('bridgePurpose')).toBe('recorder');
	});
});
