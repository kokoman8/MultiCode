// Which sites Claude may use in the Browser pane.
import { join } from 'node:path'
import type { SiteApproval } from '../../shared/ipc.ts'
import { JsonStore } from '../store.ts'
import { isLocalHost } from './launch.ts'

const DAY = 24 * 3_600_000

/** Money, identity and mail: these are asked about every time, whatever was allowed before. */
const DELICATE = /(^|[.-])(bank|banka|banking|paypal|stripe|revolut|wise|coinbase|binance|kraken|etoro|robinhood|trading212|xtb|degiro|fio|csob|kb|moneta|airbank|rb|erste|csas)([.-]|$)/i

export const siteOf = (url: string): string => {
  const { host, protocol } = new URL(url)
  return protocol === 'file:' ? '' : host.replace(/^www\./, '')
}

export const isDelicate = (site: string): boolean => DELICATE.test(site)

export class Sites {
  private readonly store: JsonStore<{ list: SiteApproval[] }>
  private readonly forSession = new Map<string, number>()
  private readonly once = new Set<string>()
  private readonly now: () => number

  constructor(folder: string, now: () => number = Date.now) {
    this.store = new JsonStore(join(folder, 'sites.json'), { list: [] })
    this.now = now
  }

  /** Project files, empty pages and servers on this PC need no approval. */
  static free(url: string): boolean {
    if (!URL.canParse(url)) return url === ''
    const { protocol, hostname } = new URL(url)
    return protocol === 'about:' || protocol === 'file:' || protocol === 'data:' || isLocalHost(hostname)
  }

  /** `page` names one load of one tab. */
  allowed(sessionId: string, url: string, page: string): boolean {
    if (Sites.free(url)) return true
    const site = siteOf(url)
    if (this.once.has(`${page}|${site}`)) return true
    if (isDelicate(site)) return false
    const until = this.forSession.get(`${sessionId}|${site}`)
    if (until !== undefined && until > this.now()) return true
    return this.store.value.list.some((s) => s.site === site)
  }

  allow(kind: 'once' | 'session' | 'always', sessionId: string, url: string, page: string): void {
    const site = siteOf(url)
    if (kind === 'always' && !isDelicate(site)) this.store.update((s) => (s.list = [...s.list.filter((e) => e.site !== site), { site, at: this.now() }]))
    else if (kind === 'session') this.forSession.set(`${sessionId}|${site}`, this.now() + DAY)
    this.once.add(`${page}|${site}`)
  }

  endSession(sessionId: string): void {
    for (const key of this.forSession.keys()) if (key.startsWith(`${sessionId}|`)) this.forSession.delete(key)
  }

  list(): SiteApproval[] {
    return [...this.store.value.list].sort((a, b) => a.site.localeCompare(b.site))
  }

  revoke(site: string): SiteApproval[] {
    this.store.update((s) => (s.list = s.list.filter((e) => e.site !== site)))
    this.once.clear()
    return this.list()
  }

  close(): void {
    this.store.close()
  }
}
