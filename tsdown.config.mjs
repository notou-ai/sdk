import { defineConfig } from "tsdown";

export default defineConfig({
	clean: true,
	deps: {
		neverBundle: ["next"],
	},
	dts: true,
	entry: {
		api: "./src/api/index.ts",
		"api-server-only": "./src/api-server-only.ts",
		browser: "./src/browser.ts",
		index: "./src/index.ts",
		next: "./src/next.ts",
		server: "./src/server.ts",
		"server-only": "./src/server-only.ts",
	},
	format: "esm",
	hash: false,
	outDir: "./dist",
	outputOptions: {
		chunkFileNames: "chunks/[name].mjs",
	},
	sourcemap: false,
	tsconfig: "./tsconfig.build.json",
});
