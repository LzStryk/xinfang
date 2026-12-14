import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ["@tongpin/server", "@tongpin/shared"] })],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    plugins: [react()],
    resolve: {
      alias: {
        "@renderer": fileURLToPath(new URL("./src/renderer", import.meta.url)),
      },
    },
    build: {
      rollupOptions: {
        input: {
          index: fileURLToPath(new URL("./src/renderer/index.html", import.meta.url)),
          browser: fileURLToPath(new URL("./src/renderer/browser.html", import.meta.url)),
          settings: fileURLToPath(new URL("./src/renderer/settings.html", import.meta.url)),
          announce: fileURLToPath(new URL("./src/renderer/announce.html", import.meta.url)),
          browserSettings: fileURLToPath(new URL("./src/renderer/browser-settings.html", import.meta.url)),
          media: fileURLToPath(new URL("./src/renderer/media.html", import.meta.url)),
        },
      },
    },
  },
});
