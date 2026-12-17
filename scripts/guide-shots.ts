// Takes the guide's pictures: every topic with a `shot` in web/src/lib/guide.ts,
// in three layouts (phone, iPad, computer), into web/public/guide/<id>-<layout>.jpg.
//
//   npm run guide:shots                 (all topics)
//   npm run guide:shots -- split inbox  (just these)
//
// The pictures are published with the app, so they must never show real money.
// This script therefore runs its own throwaway Soldi: a database built from the
// PUBLISHED migrations only (`git ls-files migrations`: the owner's private seed
// migrations are left out), plus the starter categories and the made-up demo
// data (scripts/seed-demo.ts --starter). Nothing touches your dev database.
//
// Needs Firefox (no Chromium on the owner's machine): it is driven through
// WebDriver BiDi. Set FIREFOX to its path if it isn't in the default place.
// Safe while `npm run dev` runs: separate port, separate database, and the
// build doesn't empty dist/.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { allTopics, SHOT_SIZE, type Layout } from '../web/src/lib/guide';

const ROOT = resolve(import.meta.dirname, '..');
const WORK = join(ROOT, '.wrangler', 'guide-shots'); // .wrangler/ is gitignored
const OUT = join(ROOT, 'web', 'public', 'guide');
const PORT = 8799;
const BIDI_PORT = 9223;
const APP = `http://127.0.0.1:${PORT}`;
const FIREFOX = process.env.FIREFOX ?? 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';

const LAYOUTS = SHOT_SIZE;

const only = process.argv.slice(2);
const topics = allTopics.filter((t) => t.shot && (only.length === 0 || only.includes(t.id)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function run(cmd: string, args: string[], input?: string) {
  const res = spawnSync(cmd, args, { cwd: ROOT, input, encoding: 'utf8', env: { ...process.env, CI: '1' }, shell: false });
  if (res.status !== 0) {
    console.error(res.stdout, res.stderr);
    throw new Error(`${cmd} ${args.join(' ')} failed`);
  }
  return res.stdout;
}
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const TSX = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const wrangler = (...args: string[]) => run(process.execPath, [WRANGLER, ...args]);

// ── 1. A throwaway Soldi from the public migrations ─────────────────────────
function prepare(): string {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(join(WORK, 'migrations'), { recursive: true });
  const tracked = run('git', ['ls-files', 'migrations']).split('\n').filter(Boolean);
  for (const f of tracked) copyFileSync(join(ROOT, f), join(WORK, 'migrations', f.split('/').pop()!));

  // The committed template, re-pointed from inside .wrangler/guide-shots/.
  const cfg = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8')
    .replace(/^main = "src\/index.ts"/m, 'main = "../../src/index.ts"')
    .replace(/^directory = "\.\/dist"/m, 'directory = "../../dist"');
  const cfgPath = join(WORK, 'wrangler.toml');
  writeFileSync(cfgPath, cfg);

  const state = join(WORK, 'state');
  wrangler('d1', 'migrations', 'apply', 'DB', '--local', '-c', cfgPath, '--persist-to', state);
  const starter = run(process.execPath, [TSX, 'scripts/seed-starter.ts']);
  const demo = run(process.execPath, [TSX, 'scripts/seed-demo.ts', '--starter']);
  for (const [name, sql] of [['starter.sql', starter], ['demo.sql', demo]] as const) {
    const file = join(WORK, name);
    writeFileSync(file, sql);
    wrangler('d1', 'execute', 'DB', '--local', '-c', cfgPath, '--persist-to', state, '--file', file);
  }
  return cfgPath;
}

async function waitFor(url: string, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`${url} never answered`);
}

// ── 2. Firefox over WebDriver BiDi ───────────────────────────────────────────
class Bidi {
  private ws!: WebSocket;
  private id = 0;
  private waiting = new Map<number, (m: any) => void>();
  async open(url: string) {
    this.ws = new WebSocket(url);
    await new Promise((ok, bad) => {
      this.ws.onopen = ok;
      this.ws.onerror = bad;
    });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id !== undefined) this.waiting.get(m.id)?.(m);
    };
  }
  send(method: string, params: object): Promise<any> {
    const id = ++this.id;
    return new Promise((ok, bad) => {
      this.waiting.set(id, (m) => {
        this.waiting.delete(id);
        if (m.type === 'error') bad(new Error(`${method}: ${m.error} ${m.message}`));
        else ok(m.result);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  if (topics.length === 0) throw new Error(`no topic with a shot matches: ${only.join(' ')}`);
  if (!existsSync(FIREFOX)) throw new Error(`Firefox not found at ${FIREFOX}; set FIREFOX`);

  console.log('Building the app…');
  run(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', 'web', '--emptyOutDir=false']);
  console.log('Building the demo database (public migrations + starter + demo)…');
  const cfgPath = prepare();

  const children: ChildProcess[] = [];
  const stop = () => children.forEach((c) => !c.killed && c.kill());
  process.on('exit', stop);
  try {
    console.log('Starting the demo server…');
    const dev = spawn(
      process.execPath,
      [WRANGLER, 'dev', '-c', cfgPath, '--persist-to', join(WORK, 'state'), '--port', String(PORT), '--ip', '127.0.0.1', '--var', 'DEV_AUTH_BYPASS:1'],
      { cwd: ROOT, stdio: 'ignore', env: { ...process.env, CI: '1' } }
    );
    children.push(dev);
    await waitFor(`${APP}/api/accounts`);

    const profile = mkdtempSync(join(tmpdir(), 'soldi-shots-'));
    const ff = spawn(FIREFOX, ['--headless', '-no-remote', '-profile', profile, '--remote-debugging-port', String(BIDI_PORT), '-remote-allow-system-access'], { stdio: 'ignore' });
    children.push(ff);
    await sleep(2500);

    const b = new Bidi();
    await b.open(`ws://127.0.0.1:${BIDI_PORT}/session`);
    await b.send('session.new', { capabilities: {} });
    const { context } = await b.send('browsingContext.create', { type: 'tab' });
    const js = async (expr: string) => (await b.send('script.evaluate', { expression: expr, target: { context }, awaitPromise: true })).result;

    mkdirSync(OUT, { recursive: true });
    if (only.length === 0) for (const f of readdirSync(OUT)) if (f.endsWith('.jpg')) unlinkSync(join(OUT, f));

    for (const [layout, v] of Object.entries(LAYOUTS) as [Layout, (typeof LAYOUTS)[Layout]][]) {
      await b.send('browsingContext.setViewport', { context, viewport: { width: v.width, height: v.height }, devicePixelRatio: v.dpr });
      for (const topic of topics) {
        const shot = topic.shot!;
        const page = shot.page ?? topic.page;
        // Hash-only navigation doesn't remount the SPA: go through a blank page.
        await b.send('browsingContext.navigate', { context, url: 'about:blank', wait: 'complete' });
        await b.send('browsingContext.navigate', { context, url: `${APP}/#/${page}`, wait: 'complete' });

        const S = JSON.stringify;
        const visible = (sel: string) =>
          `[...document.querySelectorAll(${S(sel)})].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })`;
        // Wait for the page's data: the element to show, or a quiet page.
        const want = shot.open?.[0] ?? shot.click?.[0] ?? shot.focus;
        const deadline = Date.now() + 20_000;
        await sleep(1500);
        while (want && Date.now() < deadline) {
          const r = await js(`!!${visible(want)} || !!${visible(shot.open?.[1] ?? want)}`);
          if (r.value) break;
          await sleep(500);
        }
        await sleep(1200);

        if (shot.open && !(await js(`!!${visible(shot.open[0])}`)).value) {
          await js(`${visible(shot.open[1])}?.click()`);
          await sleep(600);
        }
        for (const sel of shot.click ?? []) {
          await js(`${visible(sel)}?.click()`);
          await sleep(700);
        }
        let ringed = false;
        if (shot.focus) {
          const r = await js(`(() => { const e = ${visible(shot.focus)}; if (!e) return false;
            e.scrollIntoView({ block: 'center' });
            e.style.outline = '4px solid #FE2712'; e.style.outlineOffset = '4px'; e.style.borderRadius = '6px';
            return true; })()`);
          ringed = !!r.value;
          await sleep(500);
        }

        const { data } = await b.send('browsingContext.captureScreenshot', {
          context,
          origin: 'viewport',
          format: { type: 'image/jpeg', quality: 0.82 },
        });
        writeFileSync(join(OUT, `${topic.id}-${layout}.jpg`), Buffer.from(data, 'base64'));
        console.log(`${layout.padEnd(7)} ${topic.id}${shot.focus && !ringed ? '   (focus not found: no ring)' : ''}`);
      }
    }
    b.close();
  } finally {
    stop();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
