import { describe, expect, it } from "vitest";
import { hasRenderableVideoPath } from "./videoSource";

describe("hasRenderableVideoPath", () => {
	it("rejects empty and missing paths", () => {
		expect(hasRenderableVideoPath(null)).toBe(false);
		expect(hasRenderableVideoPath(undefined)).toBe(false);
		expect(hasRenderableVideoPath("")).toBe(false);
		expect(hasRenderableVideoPath("   ")).toBe(false);
	});

	it("accepts usable video paths", () => {
		expect(hasRenderableVideoPath("browser://recordly/recording/123")).toBe(true);
		expect(hasRenderableVideoPath("file:///Users/test/Desktop/capture.mp4")).toBe(true);
	});
});
