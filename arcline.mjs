#!/usr/bin/env node
// Arcline CLI: render videos made with code on Arcline's cloud.
//
//   arcline login                 sign in with Google in the browser
//   arcline render [path]         render a project folder (or its scene.mjs / video.json) -> video link
//   arcline credits               your balance
//   arcline logout                forget the key on this computer
//   arcline update                update now (it also updates itself, checking at most once a day)
//   arcline verify                check this file against its GitHub release and arcline.video's manifest
//
// What it does, what it touches and how to check it: SECURITY.md (https://arcline.video/cli/security.md).
//
// One file, no dependencies, Node 18+. Install: curl -fsSL https://arcline.video/install.sh | sh
// Updates: https://arcline.video/cli/latest.json names the version and the sha256 of its file; the file comes from
// this repo's GitHub release and is used only if its sha256 matches. ARCLINE_NO_UPDATE=1 turns updates off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';

const VERSION = '0.4.0';
const ORIGIN = (process.env.ARCLINE_URL || 'https://arcline.video').replace(/\/+$/, '');
const HOME = process.env.ARCLINE_HOME || path.join(os.homedir(), '.arcline');
const CONFIG = path.join(HOME, 'config.json');
const PROJECTS = path.join(HOME, 'projects.json');
const UPDATE_STATE = path.join(HOME, 'update.json');
const MANIFEST = process.env.ARCLINE_MANIFEST || `${ORIGIN}/cli/latest.json`;

const tty = process.stderr.isTTY;
const c = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : String(s));
const dim = c(2), bold = c(1), green = c(32), red = c(31), violet = c(35);
const say = (s = '') => process.stderr.write(`${s}\n`);
// Text from the server, before it is printed: no escape sequences or control characters that could rewrite the terminal.
const clean = (t) => String(t ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, '');
const die = (msg, code = 1) => {
	say(red(`Error: ${msg}`));
	process.exit(code);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readJson = (f, d) => {
	try {
		return JSON.parse(fs.readFileSync(f, 'utf8'));
	} catch {
		return d;
	}
};
const writeJson = (f, v) => {
	fs.mkdirSync(path.dirname(f), {recursive: true, mode: 0o700});
	try {
		fs.chmodSync(HOME, 0o700); // the keys live here: only you
	} catch {}
	fs.writeFileSync(f, JSON.stringify(v, null, 2), {mode: 0o600});
};

// ---------------------------------------------------------------- HTTP
const api = async (method, p, {key, body, raw, type, ok = [200]} = {}) => {
	const headers = {'User-Agent': `arcline-cli/${VERSION}`};
	if (key) headers.Authorization = `Bearer ${key}`;
	let data;
	if (raw) {
		data = raw;
		headers['Content-Type'] = type || 'application/octet-stream';
	} else if (body !== undefined) {
		data = JSON.stringify(body);
		headers['Content-Type'] = 'application/json';
	}
	let r;
	try {
		r = await fetch(p.startsWith('http') ? p : ORIGIN + p, {method, headers, body: data, redirect: 'follow'});
	} catch (e) {
		// status 0: no answer at all. Callers waiting on something retry it like a 5xx; others show it.
		throw Object.assign(new Error(`could not reach ${ORIGIN} (${e.cause?.code || e.message})`), {status: 0});
	}
	const text = await r.text();
	let j = null;
	try {
		j = text ? JSON.parse(text) : null;
	} catch {}
	if (!ok.includes(r.status)) {
		const e = new Error(clean(j?.error) || `${method} ${p}: HTTP ${r.status}`);
		if (r.status === 402) e.message += ' Check your plan with arcline billing.';
		e.status = r.status;
		throw e;
	}
	return {status: r.status, data: j};
};

const config = () => readJson(CONFIG, {});
const needKey = () => {
	const k = process.env.ARCLINE_KEY || config().key;
	if (!k) die('not signed in. Run: arcline login');
	return k;
};

// ---------------------------------------------------------------- login
// Opens only Arcline's approval page or the fixed billing settings URL, never a scheme or host the server chose; on Windows without cmd.exe,
// which would read &, | and ^ in the URL as commands.
const openUrl = (u, billingPage = false) => {
	let url;
	try {
		url = new URL(u);
	} catch {
		return;
	}
	if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
	if (billingPage ? u !== settings : url.origin !== new URL(ORIGIN).origin || url.pathname !== '/api/cli/approve' || url.href !== u || !/^[\w:/.?=&%-]+$/.test(u)) return;
	const cmd = process.platform === 'darwin' ? ['open', [u]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', u]] : ['xdg-open', [u]];
	try {
		const ch = spawn(cmd[0], cmd[1], {stdio: 'ignore', detached: true});
		ch.on('error', () => {});
		ch.unref();
	} catch {}
};

async function login() {
	const {data: s} = await api('POST', '/api/cli/login', {body: {name: `Arcline CLI on ${os.hostname()}`}});
	say(`Open this page and allow the sign-in:\n\n  ${bold(clean(s.url))}\n\nCode: ${violet(bold(clean(s.userCode)))}\n`);
	openUrl(s.url);
	const until = Date.now() + s.expiresIn * 1000;
	process.stderr.write(dim('Waiting for the browser...'));
	while (Date.now() < until) {
		await sleep((s.interval || 2) * 1000);
		let r;
		try {
			r = await api('GET', `/api/cli/login/${s.code}`, {ok: [200, 202]});
		} catch (e) {
			if (e.status === 0 || e.status >= 500) continue; // a restart or a blip: keep waiting until it expires
			say('');
			die(e.message);
		}
		if (r.status === 200) {
			writeJson(CONFIG, {key: r.data.key, user: r.data.user, origin: ORIGIN});
			say(`\r${green('Signed in')} as ${bold(clean(r.data.user.name))}${r.data.user.email ? ` (${clean(r.data.user.email)})` : ''}.          `);
			return;
		}
	}
	say('');
	die('the sign-in expired. Run arcline login again.');
}

const settings = new URL('/#app/settings', ORIGIN).href;
const canPrompt = () => process.stdin.isTTY && process.stdout.isTTY && tty && !process.env.CI;

async function billing(action = 'status', json = false) {
	if (!['status', 'start', 'manage', 'login'].includes(action)) die('Run arcline billing [status|start|manage] [--json]');
	const {data: b} = await api('GET', '/api/cli/billing', {key: needKey()});
	if (json) return console.log(JSON.stringify({...b, url: settings}));
	const plans = b.plans;
	const current = plans.find(p => p.id === b.plan);
	const price = p => `$${Number(p.usd)}/month · ${Number(p.credits).toLocaleString('en-US')} credits/month`;
	const date = d => new Date(d).toLocaleDateString('en-US', {dateStyle: 'medium'});
	say(`${bold(Number(b.balance).toFixed(2))} credits left`);
	if (b.plan) {
		say(`${bold(clean(current?.name || b.plan))} · ${clean(b.status)}${current ? ' · ' + price(current) : ''}`);
		if (b.status === 'past_due' || b.status === 'incomplete') say('Check your payment method in billing settings.');
		else if (b.cancelAtPeriodEnd) say(b.periodEnd ? `Ends on ${date(b.periodEnd)}.` : 'Ends after this billing period.');
		else if (b.status === 'trialing' && b.trialEnd) say(`Free trial ends on ${date(b.trialEnd)}.`);
		else if (b.periodEnd) say(`Renews on ${date(b.periodEnd)}.`);
		if (b.balance <= 0) say('No credits left. Run arcline billing manage to review your plan.');
	} else if (b.on) {
		say('No plan yet.');
		for (const p of plans) {
			const trial = b.trialAvailable && p.trialDays > 0 ? ` · ${Number(p.trialDays)} days free if you select the trial` : '';
			say(`  ${bold(clean(p.name))} · ${price(p)}${trial}`);
		}
	}
	if (!b.on) return say('Billing is unavailable right now.');
	if (action === 'login' && b.plan) return;
	say(`${b.plan ? 'Manage your plan' : 'Choose a plan'} in your browser: ${clean(settings)}`);
	if (action === 'status' || !canPrompt()) return;
	if (action === 'login') {
		const rl = readline.createInterface({input: process.stdin, output: process.stderr});
		const answer = await new Promise(resolve => {
			rl.once('close', () => resolve(''));
			rl.once('SIGINT', () => rl.close());
			rl.question('Open plans in your browser now? [y/N] ', resolve);
		});
		rl.close();
		if (!/^y(es)?$/i.test(answer.trim())) return say('Later: arcline billing start');
	}
	openUrl(settings, true);
}

async function credits() {
	const {data} = await api('GET', '/api/cli/me', {key: needKey()}).catch((e) => die(e.message));
	say(`${bold(clean(data.user.name))}${data.user.email ? dim(` (${clean(data.user.email)})`) : ''}`);
	say(`${bold(Number(data.balance).toFixed(2))} credits ${dim('(arcline billing for plan details)')}`);
}

function logout() {
	const had = fs.existsSync(CONFIG);
	fs.rmSync(CONFIG, {force: true});
	say(had ? 'Signed out on this computer.' : 'Not signed in.');
}

// ---------------------------------------------------------------- packing a project (ustar + gzip)
const SKIP_DIRS = new Set(['node_modules', '.git', '.out', '.cache', 'dist', 'build', 'out']);
// .arclineignore in the project folder: one pattern a line, # comments. `secrets.json`, `*.key`, `private/`,
// `data/**/*.csv`; a pattern without a slash matches that name in any folder, `/x` only at the top.
const globRe = (g) => {
	let r = '';
	for (let i = 0; i < g.length; i++) {
		const ch = g[i];
		if (ch === '*' && g[i + 1] === '*') {
			r += g[i + 2] === '/' ? '(?:.*/)?' : '.*';
			i += g[i + 2] === '/' ? 2 : 1;
		} else if (ch === '*') r += '[^/]*';
		else if (ch === '?') r += '[^/]';
		else r += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
	}
	return r;
};
const ignoreOf = (root) => {
	let text = '';
	try {
		text = fs.readFileSync(path.join(root, '.arclineignore'), 'utf8');
	} catch {
		return () => false;
	}
	const res = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
		const dir = l.endsWith('/');
		let g = l.replace(/\/+$/, '');
		const anchored = g.startsWith('/') || g.includes('/');
		g = g.replace(/^\//, '');
		return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${globRe(g)}${dir ? '/' : '(?:/|$)'}`);
	});
	return (rel, isDir) => res.some((re) => re.test(isDir ? `${rel}/` : rel));
};
const walk = (root) => {
	const files = [];
	const ignored = ignoreOf(root);
	const go = (dir, rel) => {
		for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
			if (e.name.startsWith('.')) continue;
			const full = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name;
			if (ignored(r, e.isDirectory())) continue;
			if (e.isDirectory()) {
				if (!SKIP_DIRS.has(e.name)) go(full, r);
			} else if (e.isFile() && !/\.(mp4|mov|mkv|webm)$/i.test(e.name)) files.push([r, full]); // rendered videos stay home
		}
	};
	go(root, '');
	return files;
};
const tarHeader = (name, size, mtime) => {
	const h = Buffer.alloc(512);
	let prefix = '';
	if (Buffer.byteLength(name) > 100) {
		const i = name.lastIndexOf('/', 154);
		if (i <= 0 || Buffer.byteLength(name.slice(i + 1)) > 100) throw new Error(`path too long: ${name}`);
		prefix = name.slice(0, i);
		name = name.slice(i + 1);
	}
	const put = (s, off, len) => h.write(s, off, len, 'utf8');
	const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
	put(name, 0, 100);
	put(oct(0o644, 8), 100, 8);
	put(oct(0, 8), 108, 8);
	put(oct(0, 8), 116, 8);
	put(oct(size, 12), 124, 12);
	put(oct(Math.floor(mtime / 1000), 12), 136, 12);
	put('        ', 148, 8);
	put('0', 156, 1);
	put('ustar\0', 257, 6);
	put('00', 263, 2);
	put(prefix, 345, 155);
	let sum = 0;
	for (const b of h) sum += b;
	put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
	return h;
};
const pack = (root) => {
	const parts = [], sizes = [];
	let bytes = 0;
	const files = walk(root);
	for (const [rel, full] of files) {
		const data = fs.readFileSync(full);
		sizes.push([rel, data.length]);
		bytes += data.length;
		parts.push(tarHeader(rel, data.length, fs.statSync(full).mtimeMs), data, Buffer.alloc((512 - (data.length % 512)) % 512));
	}
	parts.push(Buffer.alloc(1024));
	return {gz: zlib.gzipSync(Buffer.concat(parts)), files: files.length, bytes, sizes};
};

// ---------------------------------------------------------------- render
const fmtMB = (b) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const findEntry = (dir) => ['scene.mjs', 'video.json'].find((f) => fs.existsSync(path.join(dir, f)));

async function render(args) {
	const key = needKey();
	let target = path.resolve(args._[0] || '.');
	if (!fs.existsSync(target)) die(`${target} does not exist`);
	let dir = target, entry = args.entry;
	if (fs.statSync(target).isFile()) {
		dir = path.dirname(target);
		entry = entry || path.basename(target);
	}
	entry = entry || findEntry(dir);
	if (!entry) die(`no scene.mjs or video.json in ${dir}. Pass the file, or --entry <file>.`);
	const output = args.o || args.out;
	const out = output || args.download ? path.resolve(output || `${path.basename(dir) || 'video'}.mp4`) : null;

	// One Arcline project per folder, kept between renders (only changed files matter to it).
	const all = readJson(PROJECTS, {});
	let proj = all[dir];
	const pk = pack(dir);
	say(`${violet('Arcline')} ${dim(`render ${path.relative(process.cwd(), dir) || '.'} (${entry}, ${pk.files} files, ${fmtMB(pk.bytes)})`)}`);
	const upload = () => api('PUT', `/api/v1/projects/${proj.id}/source`, {key: proj.key, raw: pk.gz, type: 'application/gzip'});
	if (proj) {
		try {
			await upload();
		} catch (e) {
			if (e.status !== 401 && e.status !== 403 && e.status !== 404) die(e.message);
			proj = null;
		}
	}
	if (!proj) {
		// The first upload of this folder: say exactly what leaves this computer.
		say(`\nThese files go to Arcline ${dim('(dot-files, node_modules and videos never do; add more to .arclineignore)')}:`);
		const shown = pk.sizes.slice(0, 40);
		for (const [rel, n] of shown) say(`  ${rel} ${dim(fmtMB(n))}`);
		if (pk.sizes.length > shown.length) say(dim(`  ...and ${pk.sizes.length - shown.length} more`));
		if (!args.yes && !args.y) {
			if (!process.stdin.isTTY) die('this folder was never uploaded. Check the list above, then run again with --yes.');
			const rl = readline.createInterface({input: process.stdin, output: process.stderr});
			const a = await new Promise((r) => rl.question(`Upload ${pk.files} files (${fmtMB(pk.bytes)})? [Y/n] `, r));
			rl.close();
			if (/^n/i.test(a.trim())) die('nothing was uploaded.', 1);
		}
		const {data} = await api('POST', '/api/cli/projects', {key, body: {title: path.basename(dir)}}).catch((e) => die(e.message));
		proj = {id: data.id, key: data.key};
		all[dir] = proj;
		writeJson(PROJECTS, all);
		await upload().catch((e) => die(e.message));
	}
	say(dim(`Uploaded to ${proj.id}.`));

	const {data: rn} = await api('POST', `/api/v1/projects/${proj.id}/render`, {key: proj.key, body: {entry}}).catch((e) => die(e.message));
	const t0 = Date.now();
	let last = '';
	for (;;) {
		await sleep(2000);
		let st;
		try {
			st = (await api('GET', `/api/v1/projects/${proj.id}/renders/${rn.id}`, {key: proj.key})).data;
		} catch (e) {
			if (e.status === 0 || e.status >= 500) continue;
			die(e.message);
		}
		const secs = Math.round((Date.now() - t0) / 1000);
		if (st.status === 'running') {
			const pg = st.progress?.total ? ` ${Math.floor((100 * st.progress.done) / st.progress.total)}% (${st.progress.done}/${st.progress.total} frames)` : '';
			const line = `Rendering...${pg} ${dim(`${secs} s`)}`;
			if (tty) process.stderr.write(`\r\x1b[2K${line}`);
			else if (line !== last && secs % 10 < 2) say(line);
			last = line;
			continue;
		}
		if (tty) process.stderr.write('\r\x1b[2K');
		if (st.status !== 'done') die(`the render failed: ${clean(st.error || st.status)}${st.credits ? ` (${st.credits} credits used)` : ''}`);
		say(`${green('Done')} ${dim(`${st.seconds ? `${Number(st.seconds).toFixed(1)} s video, ` : ''}${secs} s, ${st.credits ?? 0} credits`)}`);
		// Print the player URL before any optional download. Keep stdout usable in scripts.
		const link = st.share || st.video || st.link;
		if (link) {
			if (!st.share) say(st.video ? 'Temporary video link:' : 'Video API link (requires a project key):');
			console.log(clean(link).replace(/[\r\n]/g, ''));
		} else {
			say(`No video link returned for render ${clean(rn.id)}. Check ${ORIGIN}/#app/renders`);
		}
		if (!out) return;
		const r = await fetch(st.video || `${ORIGIN}/api/v1/projects/${proj.id}/renders/${rn.id}/video.mp4`, {headers: st.video ? {} : {Authorization: `Bearer ${proj.key}`}});
		if (!r.ok) die(`could not download the video (HTTP ${r.status}).`);
		fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
		say(`Saved ${bold(path.relative(process.cwd(), out) || out)}`);
		return;
	}
}

// ---------------------------------------------------------------- updates
const newer = (a, b) => {
	const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
	for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
	return false;
};
const SELF = (() => {
	try {
		return fs.realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return null;
	}
})();
// Downloads the manifest's version, checks its sha256 and replaces this file. Returns the new version or null.
async function updateTo(m) {
	// Exactly this version's release file of lizard-build/arcline-cli. The parsed URL must be the same string: fetch
	// would resolve "../" or "%2e%2e" to another repository while a prefix check still passed.
	const want = `https://github.com/lizard-build/arcline-cli/releases/download/v${m.version}/arcline.mjs`;
	if (!SELF || !/^\d+\.\d+\.\d+$/.test(m.version) || !/^[0-9a-f]{64}$/.test(m.sha256) || m.url !== want || new URL(m.url).href !== want)
		throw new Error('the update manifest is not valid');
	const r = await fetch(m.url, {signal: AbortSignal.timeout(30_000)});
	if (!r.ok) throw new Error(`download failed (HTTP ${r.status})`);
	const buf = Buffer.from(await r.arrayBuffer());
	if (crypto.createHash('sha256').update(buf).digest('hex') !== m.sha256) throw new Error('the download does not match its sha256; not installed');
	if (!buf.subarray(0, 20).toString().startsWith('#!/usr/bin/env node')) throw new Error('the download is not the Arcline CLI');
	const tmp = `${SELF}.new-${process.pid}`;
	fs.writeFileSync(tmp, buf, {mode: 0o755});
	fs.renameSync(tmp, SELF);
	return m.version;
}
const manifest = async (ms) => {
	const r = await fetch(MANIFEST, {signal: AbortSignal.timeout(ms), headers: {'User-Agent': `arcline-cli/${VERSION}`}});
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	return r.json();
};
// Once a day at most, never in CI or when switched off; never slows a command down by more than a moment.
function autoUpdate() {
	if (process.env.ARCLINE_NO_UPDATE || process.env.CI || !SELF) return null;
	const st = readJson(UPDATE_STATE, {});
	if (Date.now() - (st.checkedAt || 0) < 24 * 3600_000) return null;
	try {
		fs.accessSync(path.dirname(SELF), fs.constants.W_OK);
	} catch {
		return null;
	}
	return (async () => {
		writeJson(UPDATE_STATE, {...st, checkedAt: Date.now()});
		const m = await manifest(3000);
		if (!newer(m.version, VERSION)) return null;
		return updateTo(m);
	})().catch(() => null);
}
async function update() {
	let m;
	try {
		m = await manifest(10_000);
	} catch (e) {
		die(`could not read ${MANIFEST} (${e.message})`);
	}
	writeJson(UPDATE_STATE, {...readJson(UPDATE_STATE, {}), checkedAt: Date.now()});
	if (!newer(m.version, VERSION)) return say(`arcline ${VERSION} is the latest.`);
	try {
		say(`${green('Updated')} arcline ${VERSION} -> ${await updateTo(m)}`);
	} catch (e) {
		die(e.message);
	}
}

// Is this file the published one? sha256 of itself vs its version's GitHub release and the manifest.
async function verify() {
	if (!SELF) die('cannot find this file on disk');
	const mine = crypto.createHash('sha256').update(fs.readFileSync(SELF)).digest('hex');
	const rel = `https://github.com/lizard-build/arcline-cli/releases/download/v${VERSION}/arcline.mjs`;
	say(`file     ${SELF}`);
	say(`version  ${VERSION}`);
	say(`sha256   ${mine}`);
	let ok = true;
	try {
		const r = await fetch(rel, {signal: AbortSignal.timeout(20_000)});
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const theirs = crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex');
		say(`release  ${theirs === mine ? green('matches') : red(`DIFFERENT (${theirs})`)}  ${dim(rel)}`);
		ok &&= theirs === mine;
	} catch (e) {
		say(`release  ${red(`could not check (${e.message})`)}  ${dim(rel)}`);
		ok = false;
	}
	try {
		const m = await manifest(10_000);
		if (m.version === VERSION) {
			say(`manifest ${m.sha256 === mine ? green('matches') : red(`DIFFERENT (${m.sha256})`)}  ${dim(MANIFEST)}`);
			ok &&= m.sha256 === mine;
		} else say(`manifest ${dim(`names ${m.version}${newer(m.version, VERSION) ? ' (newer: arcline update)' : ''}, not this version`)}  ${dim(MANIFEST)}`);
	} catch (e) {
		say(`manifest ${red(`could not check (${e.message})`)}`);
	}
	say(ok ? green('This is the published Arcline CLI.') : red('This file is NOT the published one, or could not be checked.'));
	say(dim('What it does and touches: https://arcline.video/cli/security.md'));
	if (!ok) process.exit(1);
}

// ---------------------------------------------------------------- main
const parse = (argv) => {
	const a = {_: []};
	for (let i = 0; i < argv.length; i++) {
		const s = argv[i];
		if (s === '-o' || s === '--out' || s === '--entry') {
			if (!argv[i + 1] || argv[i + 1].startsWith('-')) die(`${s} needs a file path`);
			a[s.replace(/^-+/, '')] = argv[++i];
		}
		else if (s === '-y') a.yes = true;
		else if (s.startsWith('--')) a[s.slice(2)] = true;
		else a._.push(s);
	}
	return a;
};
const HELP = `${bold('arcline')} ${dim(VERSION)}: render videos made with code on Arcline

  arcline login              sign in with Google (opens the browser)
  arcline render [path]      render in the cloud and print the video link
      --download             also save <folder>.mp4
      -o, --out <file>       also save the mp4 at this path
      --entry <file>         the entry file, when the folder has several
      -y, --yes              upload a new folder without asking (lists its files first)
  arcline billing [--json]   plan, trial eligibility and credits
  arcline billing start      choose a plan or trial in your browser
  arcline billing manage     manage your subscription in your browser
  arcline credits            your balance
  arcline logout             forget the key on this computer
  arcline update             update now (it checks once a day by itself; ARCLINE_NO_UPDATE=1 turns that off)
  arcline verify             check this file is the published one (sha256 vs GitHub release and arcline.video)

Renders are charged in credits for what they use. ${dim(ORIGIN)}`;

const [cmd, ...rest] = process.argv.slice(2);
const args = parse(rest);
const pendingUpdate = ['update', 'verify', '--version', '-v'].includes(cmd) ? null : autoUpdate();
try {
	if (cmd === 'login') {
		await login();
		await billing('login').catch(() => say('Could not read your plan. Try arcline billing later.'));
	}
	else if (cmd === 'billing') {
		if (args._.length > 1 || args._[0] === 'login') die('Run arcline billing [status|start|manage] [--json]');
		await billing(args._[0], args.json);
	}
	else if (cmd === 'render') await render(args);
	else if (cmd === 'credits' || cmd === 'whoami') await credits();
	else if (cmd === 'logout') logout();
	else if (cmd === 'update') await update();
	else if (cmd === 'verify') await verify();
	else if (cmd === '--version' || cmd === '-v') console.log(VERSION);
	else {
		say(HELP);
		if (cmd && cmd !== 'help' && cmd !== '--help' && cmd !== '-h') process.exit(1);
	}
} catch (e) {
	die(e.message);
}
if (pendingUpdate) {
	const v = await Promise.race([pendingUpdate, sleep(4000).then(() => null)]);
	if (v) say(dim(`arcline updated itself: ${VERSION} -> ${v}`));
}
