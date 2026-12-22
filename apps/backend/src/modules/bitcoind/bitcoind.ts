import {BitcoindManager} from './manager.js'
import {ensureConfig} from '../config/config.js'
import {rpcClient} from './rpc-client.js'
import {isFullySynced, markFullySynced} from './malloc-arenas.js'

import type {BitcoindVersion, BitcoindStatus, BitcoindLifecycleResponse, ExitInfo} from '#types'
import type WebSocket from 'ws'

// Single bitcoind manager instance that is used throughout the backend
export const bitcoind = new BitcoindManager()

// Boot up bitcoind
export async function bootBitcoind(): Promise<void> {
	// Ensure that the bitcoind configuration files are written and up-to-date before starting bitcoind
	await ensureConfig()

	bitcoind.start()
	watchSync()
}

// Records once that the node has finished its initial sync (see malloc-arenas.ts)
const SYNC_CHECK_MS = 10 * 60 * 1000
function watchSync() {
	const check = async () => {
		if (isFullySynced() || !bitcoind.status().running) return
		try {
			const info = await rpcClient.command<{initialblockdownload: boolean; blocks: number; headers: number}>(
				'getblockchaininfo',
			)
			if (!info.initialblockdownload && info.blocks > 0 && info.blocks === info.headers) markFullySynced()
		} catch {
			// RPC not up yet (e.g., still loading the block index): try again on the next check
		}
	}
	setInterval(check, SYNC_CHECK_MS).unref()
	setTimeout(check, 60 * 1000).unref()
}

// Public façade for the singleton BitcoindManager.
// Gives routes a one-liner API: `app.post('/restart', bitcoind.restart)`.

export const version = (): BitcoindVersion => bitcoind.versionInfo

export const status = (): BitcoindStatus => bitcoind.status()

export const start = (): BitcoindLifecycleResponse => {
	if (status().running) return {...status(), result: 'no_op'}
	bitcoind.start()
	return {...status(), result: 'started'}
}

export const stop = async (): Promise<BitcoindLifecycleResponse> => {
	if (!status().running) return {...status(), result: 'no_op'}
	await bitcoind.stop()
	return {...status(), result: 'stopped'}
}

export const restart = async (): Promise<BitcoindLifecycleResponse> => {
	await bitcoind.restart()
	return {...status(), result: 'started'}
}

export const exitInfo = (): ExitInfo | null => bitcoind.exitInfo

export const events = () => bitcoind.events

// WebSocket stream for bitcoind exit events
export function wsExitStream(socket: WebSocket) {
	const send = (payload: unknown) => socket.send(JSON.stringify(payload))

	// Sends a snapshot immediately after the client connects
	send({
		type: 'snapshot',
		running: bitcoind.status().running,
		exit: bitcoind.exitInfo, // null if never crashed
	})

	// Pushes "exit" events whenever bitcoind stops unexpectedly
	const handler = (info: ExitInfo) => send({type: 'exit', ...info})

	bitcoind.events.on('exit', handler)
	socket.on('close', () => bitcoind.events.off('exit', handler))
}
