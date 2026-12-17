#!/usr/bin/env node
// Runs wrangler with the right config file.
//
// The committed wrangler.toml is the template the Deploy to Cloudflare button
// fills in (placeholder database id, AUTH_MODE=code). An owner who keeps a
// private config in wrangler.owner.toml (gitignored) gets that file instead,
// so `npm run dev` / `npm run deploy` on their machine never touch the
// template. Anyone without that file — including Workers Builds — gets
// wrangler.toml. An explicit -c / --config always wins.
//
//   node scripts/wrangler.mjs <wrangler args...>     (or: npm run wrangler -- <args>)

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const OWNER_CONFIG = "wrangler.owner.toml";
const args = process.argv.slice(2);
const hasConfig = args.some((a) => a === "-c" || a === "--config" || a.startsWith("--config="));

if (!hasConfig && existsSync(OWNER_CONFIG)) {
  args.unshift("-c", OWNER_CONFIG);
  console.error(`[soldi] using ${OWNER_CONFIG}`);
}

const bin = join("node_modules", "wrangler", "bin", "wrangler.js");
const res = spawnSync(process.execPath, [bin, ...args], { stdio: "inherit" });
process.exit(res.status ?? 1);
