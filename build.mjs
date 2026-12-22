import { build } from "esbuild";

const shared = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: false,
  legalComments: "none",
};

await build({ ...shared, entryPoints: ["src/index.ts"], outfile: "dist/index.js" });
await build({
  ...shared,
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.js",
  banner: { js: "#!/usr/bin/env node" },
});
console.log("built dist/index.js and dist/cli.js");
