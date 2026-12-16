import type { ProviderRun, WorkDockItem } from './types'

export interface WorkAgent {
  label: string
  attach: boolean
}

function modelLabel(value: unknown) {
  const model = String(value || '')
  if (model.startsWith('[')) {
    try {
      const pair = JSON.parse(model)
      if (Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string')) {
        return [pair[0] === 'huawei-maas' ? '华为云 MaaS' : pair[0], pair[1]].join(' · ')
      }
    } catch { /* A model name may be plain text. */ }
  }
  return model
}

export function workAgents(response: Record<string, unknown>): Map<string, WorkAgent> {
  const agents = Array.isArray(response.acp_agents) ? response.acp_agents : []
  const manifests = Array.isArray(response.provider_manifests) ? response.provider_manifests : []
  const result = new Map<string, WorkAgent>()
  for (const id of Array.isArray(response.providers) ? response.providers : []) {
    const spec = agents.find(row => row.id === id)
    const manifest = manifests.find(row => row.provider_id === id)
    result.set(id, {
      label: [spec?.name || manifest?.display_name || id, modelLabel(spec?.config_options?.model)].filter(Boolean).join(' · '),
      attach: manifest?.capabilities?.resume === 'attach',
    })
  }
  return result
}

interface Attempt {
  provider_run_id: string
  task?: string
  result?: string
  error?: string
  execution_status?: string
  metadata?: { provider_session?: { scope?: string } }
}

export function workDraftStorageKey(id: string) {
  return 'amadeus.secretary.work.draft.' + id
}

export function workCancellationState(run: ProviderRun | undefined, fallbackLiveness: string) {
  if (!run || ['done', 'error', 'cancelled'].includes(run.status)) return 'idle'
  const liveness = run.metadata?.liveness as { state?: string } | undefined
  if ((liveness?.state || fallbackLiveness) !== 'cancel_pending') return 'idle'
  const cancellation = run.metadata?.cancellation as { in_flight?: boolean } | undefined
  return cancellation?.in_flight === false ? 'unconfirmed' : 'pending'
}

const terminalStatus = new Map<string, ProviderRun['status']>([
  ['run.failed', 'error'],
  ['run.cancelled', 'cancelled'],
  ['run.finished', 'done'],
])

export function appendWorkEvent(run: ProviderRun, event: NonNullable<ProviderRun['events']>[number]): ProviderRun {
  if (event.sequence && event.sequence <= (run.event_sequence ?? 0)) return run
  const resumed = event.type === 'run.status' && event.payload?.resumed === true
  const outcome = terminalStatus.get(event.type)
  let status = run.status
  if (outcome) status = outcome
  else if (event.type === 'run.status' && event.payload?.status === 'orphaned') status = 'orphaned'
  else if (resumed) status = 'queued'
  else if (status === 'queued' && event.type !== 'run.created') status = 'running'
  const active = status === 'running' || status === 'queued'
  const liveness = event.payload?.liveness
  const cancellation = event.type === 'run.status' ? event.metadata?.cancellation : undefined
  const metadata = liveness ? {
    ...run.metadata,
    liveness: { state: liveness, ...event.payload },
    ...(cancellation ? { cancellation } : {}),
  } : run.metadata
  return {
    ...run,
    status,
    event_sequence: event.sequence || run.event_sequence,
    result: outcome && typeof event.payload?.result === 'string' ? event.payload.result : run.result,
    error: outcome && typeof event.payload?.error === 'string' ? event.payload.error : run.error,
    partial_result: active
      ? (resumed ? '' : run.partial_result ?? '')
        + (event.type === 'assistant.delta' ? String(event.payload?.text || '') : '')
      : '',
    metadata,
    events: [...(run.events || []), event].slice(-260),
  }
}

export function mergeWorkRun(previous: ProviderRun | undefined, snapshot: ProviderRun): ProviderRun {
  if (!previous || (previous.event_sequence ?? 0) <= (snapshot.event_sequence ?? 0)) return snapshot
  // The query response may have been captured before events received while it
  // was in flight. Reapply only events beyond that snapshot's checkpoint.
  return (previous.events ?? []).filter(event => (event.sequence ?? 0) > (snapshot.event_sequence ?? 0))
    .reduce(appendWorkEvent, snapshot)
}

export function desktopWorkView(item: WorkDockItem | undefined, detail: Record<string, unknown> | null,
                                run: ProviderRun | undefined, agent: WorkAgent | undefined) {
  const attempts: Attempt[] = item && detail?.id === item.id && Array.isArray(detail.attempts) ? detail.attempts : []
  const latest = attempts.at(-1)
  const current = latest?.provider_run_id === item?.currentRunId ? latest : undefined
  const live = item && run?.run_id === item.currentRunId ? run : undefined
  const busy = ['queued', 'running'].includes(item?.execution || '')
  const stream = busy ? live?.partial_result : ''
  const canAmend = Boolean(item?.currentRunId && agent?.attach && item.workspaceExists !== false
    && (item.state === 'open' || item.state === 'review_ready') && item.execution === 'succeeded'
    && current?.execution_status === 'succeeded' && current.metadata?.provider_session?.scope === 'work_item')
  return {
    history: current ? attempts.slice(0, -1) : attempts,
    instruction: current?.task || live?.task || '',
    answer: current?.result || live?.result || stream || '',
    failure: current?.error || live?.error || '',
    busy, canAmend,
    needsTrust: canAmend && detail?.workspaceTrusted === false,
  }
}
