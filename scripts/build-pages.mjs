import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const clientDist = resolve(root, "dist/client");
const demosSrc = resolve(root, "pages/demos");
const pagesOut = resolve(root, "dist-pages");

if (!existsSync(resolve(clientDist, "index.html"))) {
  console.error('[build-pages] Missing dist/client/index.html — run "npm run build" first.');
  process.exit(1);
}

rmSync(pagesOut, { recursive: true, force: true });
mkdirSync(pagesOut, { recursive: true });
cpSync(clientDist, pagesOut, { recursive: true });
cpSync(demosSrc, resolve(pagesOut, "demos"), { recursive: true });

console.log(`[build-pages] Built static GitHub Pages showcase in ${pagesOut}`);
