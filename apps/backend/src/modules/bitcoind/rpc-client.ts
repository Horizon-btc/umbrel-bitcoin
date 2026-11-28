import {readFile} from 'node:fs/promises'
import Client from 'bitcoin-core'

const host = `http://${process.env['BITCOIND_IP'] || '127.0.0.1'}:${process.env['RPC_PORT'] || '8332'}`

function createCookieClient(cookiePath: string): Pick<Client, 'command'> {
	let cached: {cookie: string; client: Client} | undefined

	return {
		async command<T>(...args: Parameters<Client['command']>): Promise<T> {
			// Bitcoin replaces the cookie on restart and may remove it during shutdown.
			const cookie = (await readFile(cookiePath, 'utf8')).trim()
			if (cached?.cookie !== cookie) {
				const separator = cookie.indexOf(':')
				if (separator <= 0 || separator === cookie.length - 1) {
					throw new Error('Invalid Bitcoin RPC cookie')
				}

				cached = {
					cookie,
					client: new Client({host, username: cookie.slice(0, separator), password: cookie.slice(separator + 1)}),
				}
			}

			return cached.client.command<T>(...args)
		},
	}
}

const cookiePath = process.env['RPC_COOKIE']
export const rpcClient = cookiePath
	? createCookieClient(cookiePath)
	: new Client({host, username: 'umbrel', password: 'moneyprintergobrrr'})

// Type for getgeneralinfo RPC response
export type GeneralInfo = {
	subversion: string
}

// Helper function to get version info from RPC
export async function getVersionFromRPC(): Promise<{implementation: string; version: string}> {
	try {
		const info = await rpcClient.command<GeneralInfo>('getnetworkinfo')

		// Extract implementation from useragent (e.g., "/Satoshi:29.2.0/Knots:20251010/" -> "Bitcoin Knots")
		const subversion = info.subversion || ''
		const implementation = subversion.includes('Knots') ? 'Bitcoin Knots' : 'Bitcoin Core'

		// Use clientversion directly (e.g., "v29.2.0.knots20251010")
		const version = info.subversion || 'unknown'

		return {implementation, version}
	} catch (error) {
		console.error('[rpc-client] Failed to get version from RPC:', error)
		return {implementation: 'unknown', version: 'unknown'}
	}
}
