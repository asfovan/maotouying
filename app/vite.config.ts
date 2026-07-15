import path from "path"
import { defineConfig, normalizePath } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { viteStaticCopy } from "vite-plugin-static-copy"

const tauriDevHost = process.env.TAURI_DEV_HOST
const serverHost = tauriDevHost || "127.0.0.1"
const pdfJsDistPath = path.resolve(__dirname, "node_modules/pdfjs-dist")

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  base: "./",

  plugins: [
    react(),
    tailwindcss(),
    viteStaticCopy({
      targets: [
        {
          src: normalizePath(path.join(pdfJsDistPath, "cmaps/*")),
          dest: "pdfjs/cmaps",
          rename: { stripBase: true },
        },
        {
          src: normalizePath(path.join(pdfJsDistPath, "standard_fonts/*")),
          dest: "pdfjs/standard_fonts",
          rename: { stripBase: true },
        },
        {
          src: normalizePath(path.join(pdfJsDistPath, "wasm/*")),
          dest: "pdfjs/wasm",
          rename: { stripBase: true },
        },
        {
          src: normalizePath(path.join(pdfJsDistPath, "legacy/build/pdf.worker.min.mjs")),
          dest: "pdfjs",
          rename: { stripBase: true },
        },
      ],
    }),
  ],

  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      {
        find: /^pdfjs-dist$/,
        replacement: path.join(pdfJsDistPath, "legacy/build/pdf.mjs"),
      },
    ],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: serverHost,
    hmr: tauriDevHost
      ? {
          protocol: "ws",
          host: tauriDevHost,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },

  test: {
    environment: "node",
  },

  build: {
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          minSize: 20 * 1024,
          maxSize: 450 * 1024,
          groups: [
            {
              name: "vendor",
              test: /node_modules[\\/]/,
              priority: 10,
              entriesAware: true,
            },
          ],
        },
      },
    },
  },
}))
