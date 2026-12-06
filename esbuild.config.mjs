import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import { readFileSync } from "node:fs";

const production = process.argv[2] === "production";

/** Local time, not UTC: this is read next to file timestamps in a file manager. */
function buildStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * Other people's copyright notices, embedded at the top of main.js. Installs
 * through BRAT or the community store fetch only main.js and manifest.json, so
 * a notices file beside the plugin would not reach users; the MIT licences of
 * the code bundled here require the notice to go with every copy. `/*!` marks
 * it as a comment the minifier must keep.
 */
function noticesBanner() {
  const text = readFileSync("THIRD-PARTY-NOTICES.txt", "utf8");
  if (text.includes("*/")) throw new Error("THIRD-PARTY-NOTICES.txt must not contain */");
  return `/*!\nHubManager. Copyright (c) 2026 Mathew Lowry. MIT licence.\n\n${text}*/`;
}

const context = await esbuild.context({
  banner: { js: noticesBanner() },
  entryPoints: ["src/main.ts"],
  bundle: true,
  // `obsidian` and the Node builtins are supplied by the host at runtime.
  // Nothing else should end up bundled here: a Node-only package would
  // silently break the plugin on mobile.
  external: ["obsidian", "electron", ...builtins],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: production,
  // Stamped into the bundle so `main.js` differs on every build. Obsidian Sync
  // has nothing to carry when a rebuild produces a byte-identical file, which
  // is exactly the trap hit on 2026-09-04.
  define: {
    __BUILD_STAMP__: JSON.stringify(buildStamp()),
  },
});

if (production) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
