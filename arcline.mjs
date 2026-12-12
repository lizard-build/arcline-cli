#!/usr/bin/env node
// Arcline CLI: render videos made with code on Arcline's cloud.
//
//   arcline login                 sign in with Google in the browser
//   arcline render [path]         render a project folder (or its scene.mjs / video.json) -> <folder>.mp4
//   arcline credits               your balance
//   arcline logout                forget the key on this computer
//
// One file, no dependencies, Node 18+. Install: curl -fsSL https://arcline.video/install.sh | sh
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawn} from 'node:child_process';

const VERSION = '0.1.0';
const ORIGIN = (process.env.ARCLINE_URL || 'https://arcline.video').replace(/\/+$/, '');
const HOME = process.env.ARCLINE_HOME || path.join(os.homedir(), '.arcline');
const CONFIG = path.join(HOME, 'config.json');
const PROJECTS = path.join(HOME, 'projects.json');

const tty = process.stderr.isTTY;
const c = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : String(s));
const dim = c(2), bold = c(1), green = c(32), red = c(31), violet = c(35);
const say = (s = '') => process.stderr.write(`${s}\n`);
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
		die(`could not reach ${ORIGIN} (${e.cause?.code || e.message})`);
	}
	const text = await r.text();
	let j = null;
	try {
		j = text ? JSON.parse(text) : null;
	} catch {}
	if (!ok.includes(r.status)) {
		const e = new Error(j?.error || `${method} ${p}: HTTP ${r.status}`);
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
const openUrl = (u) => {
	const cmd = process.platform === 'darwin' ? ['open', [u]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : ['xdg-open', [u]];
	try {
		const ch = spawn(cmd[0], cmd[1], {stdio: 'ignore', detached: true});
		ch.on('error', () => {});
		ch.unref();
	} catch {}
};

async function login() {
	const {data: s} = await api('POST', '/api/cli/login', {body: {name: `Arcline CLI on ${os.hostname()}`}});
	say(`Open this page and allow the sign-in:\n\n  ${bold(s.url)}\n\nCode: ${violet(bold(s.userCode))}\n`);
	openUrl(s.url);
	const until = Date.now() + s.expiresIn * 1000;
	process.stderr.write(dim('Waiting for the browser...'));
	while (Date.now() < until) {
		await sleep((s.interval || 2) * 1000);
		let r;
		try {
			r = await api('GET', `/api/cli/login/${s.code}`, {ok: [200, 202]});
		} catch (e) {
			say('');
			die(e.message);
		}
		if (r.status === 200) {
			writeJson(CONFIG, {key: r.data.key, user: r.data.user, origin: ORIGIN});
			say(`\r${green('Signed in')} as ${bold(r.data.user.name)}${r.data.user.email ? ` (${r.data.user.email})` : ''}.          `);
			return;
		}
	}
	say('');
	die('the sign-in expired. Run arcline login again.');
}

async function credits() {
	const {data} = await api('GET', '/api/cli/me', {key: needKey()}).catch((e) => die(e.message));
	say(`${bold(data.user.name)}${data.user.email ? dim(` (${data.user.email})`) : ''}`);
	say(`${bold(Number(data.balance).toFixed(2))} credits ${dim('(1 credit = $0.01)')}`);
}

function logout() {
	const had = fs.existsSync(CONFIG);
	fs.rmSync(CONFIG, {force: true});
	say(had ? 'Signed out on this computer.' : 'Not signed in.');
}

// ---------------------------------------------------------------- packing a project (ustar + gzip)
const SKIP_DIRS = new Set(['node_modules', '.git', '.out', '.cache', 'dist', 'build', 'out']);
const walk = (root) => {
	const files = [];
	const go = (dir, rel) => {
		for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
			if (e.name.startsWith('.')) continue;
			const full = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name;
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
	const parts = [];
	let bytes = 0;
	const files = walk(root);
	for (const [rel, full] of files) {
		const data = fs.readFileSync(full);
		bytes += data.length;
		parts.push(tarHeader(rel, data.length, fs.statSync(full).mtimeMs), data, Buffer.alloc((512 - (data.length % 512)) % 512));
	}
	parts.push(Buffer.alloc(1024));
	return {gz: zlib.gzipSync(Buffer.concat(parts)), files: files.length, bytes};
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
	const out = path.resolve(args.o || args.out || `${path.basename(dir) || 'video'}.mp4`);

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
			if (e.status >= 500) continue;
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
		if (st.status !== 'done') die(`the render failed: ${st.error || st.status}${st.credits ? ` (${st.credits} credits used)` : ''}`);
		const r = await fetch(st.video || `${ORIGIN}/api/v1/projects/${proj.id}/renders/${rn.id}/video.mp4`, {headers: st.video ? {} : {Authorization: `Bearer ${proj.key}`}});
		if (!r.ok) die(`could not download the video (HTTP ${r.status}). Link: ${st.link}`);
		fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
		say(`${green('Done')} ${bold(path.relative(process.cwd(), out) || out)} ${dim(`${st.seconds ? `${Number(st.seconds).toFixed(1)} s video, ` : ''}${secs} s, ${st.credits ?? 0} credits`)}`);
		if (st.link) say(dim(st.link));
		return;
	}
}

// ---------------------------------------------------------------- main
const parse = (argv) => {
	const a = {_: []};
	for (let i = 0; i < argv.length; i++) {
		const s = argv[i];
		if (s === '-o' || s === '--out' || s === '--entry') a[s.replace(/^-+/, '')] = argv[++i];
		else if (s.startsWith('--')) a[s.slice(2)] = true;
		else a._.push(s);
	}
	return a;
};
const HELP = `${bold('arcline')} ${dim(VERSION)}: render videos made with code on Arcline

  arcline login              sign in with Google (opens the browser)
  arcline render [path]      render a folder, or its scene.mjs / video.json
      -o, --out <file>       where to save the mp4 (default: <folder>.mp4)
      --entry <file>         the entry file, when the folder has several
  arcline credits            your balance
  arcline logout             forget the key on this computer

Renders are charged in credits for what they use. ${dim(ORIGIN)}`;

const [cmd, ...rest] = process.argv.slice(2);
const args = parse(rest);
try {
	if (cmd === 'login') await login();
	else if (cmd === 'render') await render(args);
	else if (cmd === 'credits' || cmd === 'whoami') await credits();
	else if (cmd === 'logout') logout();
	else if (cmd === '--version' || cmd === '-v') console.log(VERSION);
	else {
		say(HELP);
		if (cmd && cmd !== 'help' && cmd !== '--help' && cmd !== '-h') process.exit(1);
	}
} catch (e) {
	die(e.message);
}
