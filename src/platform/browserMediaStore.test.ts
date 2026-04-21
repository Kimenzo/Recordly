import { describe, expect, it } from "vitest";
import { createBrowserMediaStore, createMemoryBrowserMediaBackend } from "./browserMediaStore";

describe("browserMediaStore", () => {
	it("persists browser-managed bytes through the backend", async () => {
		const backend = createMemoryBrowserMediaBackend();
		const firstStore = createBrowserMediaStore({ backend });
		const secondStore = createBrowserMediaStore({ backend });
		const path = "browser://recordly/recording/test.webm";
		const bytes = new Uint8Array([1, 2, 3, 4]);

		await firstStore.registerFile({
			path,
			name: "test.webm",
			mimeType: "video/webm",
			bytes,
		});

		expect(await firstStore.hasFile(path)).toBe(true);
		expect(Array.from((await firstStore.readBytes(path)) ?? [])).toEqual([1, 2, 3, 4]);
		expect(Array.from((await secondStore.readBytes(path)) ?? [])).toEqual([1, 2, 3, 4]);

		await secondStore.deleteFile(path);

		const thirdStore = createBrowserMediaStore({ backend });
		expect(await thirdStore.readBytes(path)).toBeNull();
	});
});
