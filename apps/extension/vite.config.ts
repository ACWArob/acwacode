import "vite-plus/test/config";
import { defaultInclude, defineConfig } from "vite-plus";
import * as NodeURL from "node:url";

const DOM_TESTS = "src/**/*.dom.test.ts";
const at = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

/** `vp build --mode page` adds the content script, which Chrome loads as a classic script. */
export default defineConfig(({ mode }) => ({
  base: "./",
  build:
    mode === "page"
      ? {
          emptyOutDir: false,
          copyPublicDir: false,
          lib: {
            entry: at("src/page.ts"),
            formats: ["iife"],
            name: "kotraiPageScript",
            fileName: () => "page.js",
          },
        }
      : {
          rolldownOptions: {
            input: { sidepanel: at("sidepanel.html"), background: at("src/background.ts") },
            output: { entryFileNames: "[name].js" },
          },
        },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "extension",
          environment: "node",
          include: defaultInclude,
          exclude: ["**/node_modules/**", DOM_TESTS],
        },
      },
      // The page script, run against a DOM.
      {
        extends: true,
        test: { name: "extension-dom", environment: "jsdom", include: [DOM_TESTS] },
      },
    ],
  },
}));
