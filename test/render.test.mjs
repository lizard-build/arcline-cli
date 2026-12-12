import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync, writeFileSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const cli = fileURLToPath(new URL('../arcline.mjs', import.meta.url));
const share = 'https://arcline.video/v/demo';
const video = 'https://storage.example/video.mp4';
function render(args, status = {status:'done', share, video}, code = 200) {
	const cwd = mkdtempSync(join(tmpdir(), 'arcline-render-'));
	writeFileSync(join(cwd, 'scene.mjs'), '');
	const setup = `
		globalThis.setTimeout = callback => queueMicrotask(callback);
		globalThis.fetch = async url => {
			if (url === '${video}') {
				require('node:fs').writeFileSync('requested', '');
				return new Response('mp4', {status:${code}});
			}
			if (url.endsWith('/cli/projects')) return Response.json({id:'p',key:'test'});
			if (url.endsWith('/p/source')) return Response.json({});
			if (url.endsWith('/p/render')) return Response.json({id:'r'});
			if (url.endsWith('/p/renders/r')) return Response.json(${JSON.stringify(status)});
			throw Error('Unexpected URL: '+url);
		};
		import(${JSON.stringify(cli)});
	`;
	const r = spawnSync(process.execPath, ['-e', setup, cli, 'render', 'scene.mjs', '--yes', ...args], {
		cwd, encoding:'utf8', timeout:5000, env:{CI:'1', ARCLINE_HOME:join(cwd,'.arcline'), ARCLINE_KEY:'test'}
	});
	return {...r, cwd, requested:existsSync(join(cwd, 'requested'))};
}
test('default prints the player URL without requesting any video bytes', () => {
	const r = render([]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(r.stdout, share+'\n');
	assert.equal(r.requested, false);
});
test('explicit downloads preserve the link and save the file', () => {
	for (const args of [['--download'], ['-o','film.mp4'], ['--out','film.mp4']]) {
		const r = render(args);
		assert.equal(r.status, 0, r.stderr);
		assert.equal(r.stdout, share+'\n');
		assert.equal(readFileSync(join(r.cwd,args[1] || r.cwd.split('/').pop()+'.mp4'),'utf8'),'mp4');
	}
});
test('a download error preserves the cloud link', () => {
	const r = render(['--download'], undefined, 503);
	assert.equal(r.status,1);
	assert.equal(r.stdout,share+'\n');
});
test('missing share, failed render and missing output path', () => {
	const r = render([], {status:'done',video});
	assert.equal(r.stdout,video+'\n');
	assert.equal(r.requested,false);
	assert.equal(render([], {status:'failed',share}).stdout,'');
	assert.match(render(['-o']).stderr,/needs a file path/);
});
