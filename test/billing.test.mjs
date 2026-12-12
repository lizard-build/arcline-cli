import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../arcline.mjs', import.meta.url));
const creator = {id: 'creator', name: 'Creator', usd: 32, credits: 500, trialDays: 6};
function run(state, ...args) {
	const payload = {on: true, trialAvailable: true, balance: 10, plans: [creator], ...state};
	const setup = `
		globalThis.fetch = async (url, opts) => {
			if (url !== 'https://arcline.video/api/cli/billing' || opts.method !== 'GET' || opts.headers.Authorization !== 'Bearer arc_test') throw Error('unexpected request');
			return new Response(JSON.stringify(${JSON.stringify(payload)}));
		};
		import(${JSON.stringify(cli)});
	`;
	const r = spawnSync(process.execPath, ['-e', setup, cli, 'billing', ...args], {
		encoding: 'utf8', env: {CI: '1', ARCLINE_KEY: 'arc_test'}, timeout: 5000
	});
	assert.equal(r.status, 0, r.stderr);
	return r.stdout || r.stderr;
}
test('uses the offer from the API', () => {
	assert.match(run({}, 'start'), /\$32\/month.*500 credits.*6 days free/);
	assert.doesNotMatch(run({trialAvailable:false}), /days free/);
	assert.doesNotMatch(run({on:false}), /Choose a plan/);
});
test('existing plans never get a second offer', () => {
	for (const status of ['active','past_due','trialing','incomplete']) {
		const text = run({plan:'creator', status, balance:0}, 'start');
		assert.doesNotMatch(text, /days free|Choose a plan/);
		assert.match(text, /Manage your plan/);
		assert.match(text, /No credits left/);
		if (status === 'past_due') assert.match(text, /payment method/);
	}
});
test('JSON contains the plan and a key-free browser link', () => {
	const data = JSON.parse(run({plan:'creator'}, '--json'));
	assert.equal(data.plan, 'creator');
	assert.equal(data.url, 'https://arcline.video/#app/settings');
});
