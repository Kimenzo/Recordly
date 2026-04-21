import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function manualChunks(id: string) {
	if (!id.includes("node_modules")) {
		return undefined;
	}

	if (id.includes("/pixi.js/")) {
		return "pixi";
	}

	if (id.includes("/react/") || id.includes("/react-dom/")) {
		return "react-vendor";
	}

	if (
		id.includes("/mediabunny/") ||
		id.includes("/mp4box/") ||
		id.includes("/@fix-webm-duration/fix/")
	) {
		return "video-processing";
	}

	return undefined;
}

export default defineConfig({
	plugins: [react()],
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "src"),
		},
	},
	server: {
		host: "localhost",
		port: 3005,
		strictPort: true,
		open: "/editor",
	},
	build: {
		outDir: "dist-web",
		target: "esnext",
		minify: "terser",
		terserOptions: {
			compress: {
				drop_console: true,
				drop_debugger: true,
				pure_funcs: ["console.log", "console.debug"],
			},
		},
		rollupOptions: {
			input: path.resolve(__dirname, "index.html"),
			output: { manualChunks },
		},
		chunkSizeWarningLimit: 1000,
	},
});
