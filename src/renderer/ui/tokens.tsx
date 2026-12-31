// Tokens and cost per model, for one chat or for all of them.
import type { ReactNode } from 'react'
import { inOf, totalsOf } from '../../shared/stats.ts'
import type { ChatStats, ModelUse } from '../../shared/types.ts'
import { modelName } from '../../shared/models.ts'
import { tokens } from '../lib/util.ts'

const exact = (n: number): string => `${n.toLocaleString()} tokens`
export const money = (usd: number): string => (usd > 0 && usd < 0.01 ? 'under $0.01' : `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

export const costOf = (t: { recordedUsd: number; estimatedUsd: number; unpriced?: boolean }): string => {
  const usd = t.recordedUsd + t.estimatedUsd
  if (usd === 0 && t.unpriced) return '—'
  return `${t.estimatedUsd > 0 ? '≈ ' : ''}${money(usd)}`
}

function Line({ m }: { m: ModelUse }): ReactNode {
  const all = inOf(m)
  return (
    <tr>
      <th scope="row">{modelName(m.model)}</th>
      <td title={`${exact(all)}\n${exact(m.input)} new\n${exact(m.cacheRead)} from the cache\n${exact(m.cacheWrite)} written to the cache`}>{tokens(all)}</td>
      <td title={exact(m.output)}>{tokens(m.output)}</td>
      <td title={exact(all + m.output)}>{tokens(all + m.output)}</td>
      <td title={m.provider === 'codex' ? 'Codex does not report costs' : undefined}>{costOf(m)}</td>
    </tr>
  )
}

export function TokenTable({ stats }: { stats: ChatStats }): ReactNode {
  if (stats.error) return <div className="notice-row error">The numbers could not be read: {stats.error}</div>
  if (!stats.models.length) return <p className="muted">No tokens are recorded yet.</p>
  const t = totalsOf(stats.models)
  const codex = stats.models.some((m) => m.provider === 'codex')
  const unknown = stats.models.some((m) => m.unpriced && m.provider !== 'codex')
  return (
    <>
      <table className="token-table">
        <thead><tr><th>Model</th><th>In</th><th>Out</th><th>Combined</th><th>Cost</th></tr></thead>
        <tbody>{stats.models.map((m) => <Line key={`${m.provider ?? ''}${m.model}`} m={m} />)}</tbody>
        <tfoot><tr><th scope="row">All models</th><td title={exact(t.in)}>{tokens(t.in)}</td><td title={exact(t.out)}>{tokens(t.out)}</td><td title={exact(t.in + t.out)}>{tokens(t.in + t.out)}</td><td>{costOf(t)}</td></tr></tfoot>
      </table>
      <p className="muted small-text">
        {t.in > 0 && `${Math.round((t.cached / t.in) * 100)}% of the tokens in came from the cache, which costs far less. `}
        The cost is what this would cost at API prices, not what you pay with your plan.
        {t.estimatedUsd > 0 && ` Claude Code recorded ${money(t.recordedUsd)}. The other ${money(t.estimatedUsd)} is worked out from the published prices, for answers it recorded no cost for.`}
        {unknown && ' Some models have no recorded price, so their cost is left out.'}
        {codex && ' Codex reports tokens but no costs, and only counts from this version of MultiCode on.'}
      </p>
    </>
  )
}
