import path from "path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const host = process.env.TAURI_DEV_HOST
const CHUNK_SIZE_LIMIT = 450 * 1024

function normalizeModuleId(moduleId: string) {
  return moduleId.replace(/\\/g, "/")
}

function isMarkdownVendor(moduleId: string) {
  const id = normalizeModuleId(moduleId)
  return /node_modules\/(react-markdown|remark-|micromark|mdast-|hast-|unified|vfile|vfile-|property-information|comma-separated-tokens|space-separated-tokens|trim-lines|trough|zwitch|bail|devlop|decode-named-character-reference|character-entities|markdown-table)\//.test(id)
}

function isMilkdownVendor(moduleId: string) {
  const id = normalizeModuleId(moduleId)
  return /node_modules\/(@milkdown|@codemirror|@lezer)\//.test(id) || /node_modules\/prosemirror-/.test(id)
}

function isVitePreloadHelper(moduleId: string) {
  return normalizeModuleId(moduleId).includes("vite/preload-helper")
}

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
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
          maxSize: CHUNK_SIZE_LIMIT,
          groups: [
            {
              name: "vite-preload-helper",
              test: isVitePreloadHelper,
              priority: 100,
              minSize: 0,
            },
            {
              name: "react-vendor",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 40,
            },
            {
              name: "markdown-vendor",
              test: isMarkdownVendor,
              priority: 35,
              maxSize: 300 * 1024,
            },
            {
              name: "base-ui-vendor",
              test: /node_modules[\\/](@base-ui|@floating-ui)[\\/]/,
              priority: 30,
              maxSize: 300 * 1024,
            },
            {
              name: "milkdown-vendor",
              test: isMilkdownVendor,
              priority: 25,
              maxSize: 350 * 1024,
            },
          ],
        },
      },
    },
  },
}))
