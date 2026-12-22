// glibc gives every thread that allocates its own malloc arena, and arenas keep the memory they
// have used. bitcoind runs many threads, so a node that has been up for a long time holds a lot
// of freed memory it never returns. Running it with a single arena (MALLOC_ARENA_MAX=1) avoids
// that, but makes block validation slower, so we only do it once the node has finished its
// initial sync, as Start9 does in its Bitcoin Core package:
// https://github.com/Start9Labs/bitcoin-core-startos/pull/503
// https://github.com/Start9Labs/bitcoin-core-startos/pull/507
//
// A marker file records that the node has been fully synced at least once. A reindex removes it,
// since the node then validates every block again. The setting applies from the next time
// bitcoind starts (an app update, a settings change, or a restart).

import path from 'node:path'
import fse from 'fs-extra'

import {APP_STATE_DIR, BITCOIN_CONF, UMBREL_BITCOIN_CONF} from '../../lib/paths.js'

export const FULLY_SYNCED_MARKER = path.join(APP_STATE_DIR, 'fully-synced')

// -reindex, -reindex=1, -reindex-chainstate as arguments; reindex=1 or reindex-chainstate=1 in a conf file
const REINDEX = /^-{0,2}reindex(?:-chainstate)?(?:=(?:1|true|yes))?$/i

export function asksForReindex(args: readonly string[], confTexts: readonly string[]): boolean {
	if (args.some((arg) => REINDEX.test(arg.trim()))) return true
	return confTexts.some((text) =>
		text
			.split('\n')
			.map((line) => line.replace(/#.*$/, '').replace(/\s+/g, ''))
			.some((line) => line !== '' && REINDEX.test(line)),
	)
}

// The environment to start bitcoind with. A MALLOC_ARENA_MAX already set on the container wins.
export function bitcoindEnv(fullySynced: boolean, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	if (env['MALLOC_ARENA_MAX'] !== undefined || !fullySynced) return env
	return {...env, MALLOC_ARENA_MAX: '1'}
}

export function isFullySynced(): boolean {
	return fse.pathExistsSync(FULLY_SYNCED_MARKER)
}

export function markFullySynced(): void {
	if (isFullySynced()) return
	fse.outputFileSync(FULLY_SYNCED_MARKER, new Date().toISOString() + '\n')
	console.log('[bitcoind-manager] node is fully synced: bitcoind will use a single malloc arena from its next start')
}

// Called right before bitcoind starts: a reindex means a new full validation, so it runs without the limit.
export function clearIfReindexing(args: readonly string[]): void {
	if (!isFullySynced()) return
	const confTexts = [BITCOIN_CONF, UMBREL_BITCOIN_CONF].map((file) => {
		try {
			return fse.readFileSync(file, 'utf8')
		} catch {
			return ''
		}
	})
	if (!asksForReindex(args, confTexts)) return
	fse.removeSync(FULLY_SYNCED_MARKER)
	console.log(
		'[bitcoind-manager] reindex requested: bitcoind runs without the malloc arena limit until it is synced again',
	)
}
