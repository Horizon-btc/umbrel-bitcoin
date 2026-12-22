import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import {registerHooks} from 'node:module'
import {after, test} from 'node:test'
import fse from 'fs-extra'

// The backend is imported from its TypeScript sources, which import each other as .js
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) specifier = specifier.replace(/\.js$/, '.ts')
		return nextResolve(specifier, context)
	},
})

// The data directories are read from the environment when the backend is imported
const dir = await fse.mkdtemp(path.join(os.tmpdir(), 'umbrel-bitcoin-test-'))
process.env.BITCOIN_DIR = path.join(dir, 'bitcoin')
process.env.APP_STATE_DIR = path.join(dir, 'app')
after(() => fse.remove(dir))

const {BITCOIN_CONF} = await import('../apps/backend/src/lib/paths.ts')
const {asksForReindex, bitcoindEnv, isFullySynced, markFullySynced, clearIfReindexing} = await import(
	'../apps/backend/src/modules/bitcoind/malloc-arenas.ts'
)

test('a reindex is recognised as an argument or in a conf file', () => {
	for (const args of [['-reindex'], ['-reindex=1'], ['-reindex-chainstate'], ['-txindex=1', '-reindex']])
		assert.equal(asksForReindex(args, []), true, args.join(' '))
	for (const args of [['-reindex=0'], ['-txindex=1'], []]) assert.equal(asksForReindex(args, []), false, args.join(' '))
	assert.equal(asksForReindex([], ['txindex=1\nreindex=1\n']), true)
	assert.equal(asksForReindex([], ['  reindex-chainstate = 1  # once\n']), true)
	assert.equal(asksForReindex([], ['# reindex=1\nreindex=0\nprune=550\n']), false)
})

test('one malloc arena only once fully synced, and never over a value set on the container', () => {
	assert.equal(bitcoindEnv(false, {PATH: '/bin'})['MALLOC_ARENA_MAX'], undefined)
	assert.equal(bitcoindEnv(true, {PATH: '/bin'})['MALLOC_ARENA_MAX'], '1')
	assert.equal(bitcoindEnv(true, {MALLOC_ARENA_MAX: '4'})['MALLOC_ARENA_MAX'], '4')
})

test('the synced marker survives a normal start and is cleared by a reindex', async () => {
	assert.equal(isFullySynced(), false)
	markFullySynced()
	assert.equal(isFullySynced(), true)

	clearIfReindexing(['-txindex=1'])
	assert.equal(isFullySynced(), true)

	await fse.outputFile(BITCOIN_CONF, 'reindex=1\n')
	clearIfReindexing([])
	assert.equal(isFullySynced(), false)

	markFullySynced()
	await fse.outputFile(BITCOIN_CONF, 'prune=0\n')
	clearIfReindexing(['-reindex-chainstate'])
	assert.equal(isFullySynced(), false)
})
