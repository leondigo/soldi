#!/usr/bin/env node
// PostToolUse(Edit|Write) hook: block hardcoded Telegram secrets from entering source.
// exit 0 = allow, exit 2 = block with a message on stderr.
// Idempotent: reads the just-written file and scans it; makes no changes.

import { readFileSync } from "node:fs";

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

let payload;
try {
  payload = JSON.parse(readStdin() || "{}");
} catch {
  process.exit(0); // can't parse hook input — don't block
}

const filePath = payload?.tool_input?.file_path;
if (!filePath) process.exit(0);

// Only scan real source. Skip docs, example/local secret files, and this context dir.
const scan = /\.(ts|tsx|js|mjs|cjs|svelte|json|toml)$/i.test(filePath);
const skip =
  /\.example$/i.test(filePath) ||
  /(^|[\\/])\.dev\.vars$/i.test(filePath) ||
  /[\\/]\.claude[\\/]/i.test(filePath);
if (!scan || skip) process.exit(0);

let content;
try {
  content = readFileSync(filePath, "utf8");
} catch {
  process.exit(0);
}

const findings = [];

// 1. A Telegram bot-token-shaped literal (e.g. 123456789:AAExxxx...).
if (/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/.test(content)) {
  findings.push("a value shaped like a Telegram bot token");
}

// 2. A sensitive secret name assigned a quoted literal, e.g. TELEGRAM_WEBHOOK_SECRET = "abc".
//    The lookbehind excludes env references like env.TELEGRAM_BOT_TOKEN.
const hardcoded = /(?<![.\w])(TELEGRAM_BOT_TOKEN|TELEGRAM_WEBHOOK_SECRET)\s*[:=]\s*["'`][^"'`]+["'`]/;
const m = content.match(hardcoded);
if (m) findings.push(`a hardcoded value for ${m[1]}`);

if (findings.length === 0) process.exit(0);

process.stderr.write(
  `BLOCKED: ${filePath} appears to contain ${findings.join(" and ")}.\n` +
    `Secrets must be Wrangler secrets accessed via env (see .claude/rules/security-secrets.md).\n` +
    `Move the value out with: npx wrangler secret put <NAME>\n`,
);
process.exit(2);
