export function hasRenderableVideoPath(videoPath: string | null | undefined): videoPath is string {
	return typeof videoPath === "string" && videoPath.trim().length > 0;
}
