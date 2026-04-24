import { defineConfig, type UserConfig } from "tsdown";

type EntryFormat = "iife" | "esm";

const entries: Record<string, { input: string; format: EntryFormat }> = {
  background: { input: "src/background.ts", format: "esm" },
  content: { input: "src/content.ts", format: "iife" },
  "page-hooks": { input: "src/page-hooks.ts", format: "iife" },
  popup: { input: "src/popup.ts", format: "esm" },
};

export default defineConfig(
  Object.entries(entries).map(
    ([name, { input, format }]) =>
      ({
        entry: { [name]: input },
        format,
        platform: "browser",
        target: "es2022",
        outDir: "dist",
        clean: false,
        dts: false,
        sourcemap: true,
        outputOptions: {
          entryFileNames: "[name].js",
        },
      }) satisfies UserConfig,
  ),
);
