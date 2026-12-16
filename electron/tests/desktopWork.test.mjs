import assert from 'node:assert/strict'
import test from 'node:test'
import { desktopWorkStatus, filterRecentWork, normalizeWorkProjection, projectionFromEnvelope, workSelection } from '../src/renderer/components/work/workProjection.ts'
import { appendWorkEvent, desktopWorkView, mergeWorkRun, workAgents, workCancellationState, workDraftStorageKey } from '../src/renderer/components/work/desktopWork.ts'

const agents = workAgents({
  providers: ['deepseek', 'local'],
  provider_manifests: [{ provider_id: 'deepseek', capabilities: { resume: 'attach' } }],
  acp_agents: [
    { id: 'deepseek', name: 'DeepSeek Harness', config_options: { model: '["huawei-maas","model-x"]' } },
    { id: 'local', name: 'Local', config_options: { model: 'another' } },
    { id: 'disabled' },
  ],
})
const agent = agents.get('deepseek')
const item = { id: 'job', currentRunId: 'r2', state: 'review_ready', execution: 'succeeded' }
const attempt = { provider_run_id: 'r2', task: 'second', result: 'final', execution_status: 'succeeded',
  metadata: { provider_session: { scope: 'work_item' } } }
const first = { ...attempt, provider_run_id: 'r1', task: 'first' }
const detail = { id: 'job', attempts: [first, attempt] }

test('the last selected task in a full host snapshot stays addressable and searchable', () => {
  const items = Array.from({ length: 200 }, (_, i) => ({ id: String(i), title: '编写说明', projectName: '文档' }))
  Object.assign(items.at(-1), { workspacePath: 'D:\\Projects\\Aurora', pendingPermissionCount: 1, execution: 'running' })
  const projection = projectionFromEnvelope({ work: { items, projects: items, selectedWorkItemId: '199' } })
  const selected = workSelection(projection, false)
  assert.equal(selected.item.id, '199')
  assert.equal(selected.missing, false)
  assert.equal(projection.projects.length, items.length)
  assert.equal(desktopWorkStatus(selected.item), '待授权')
  assert.deepEqual(filterRecentWork(projection.items, ' 文档  说明   projects/AURORA '), [selected.item])
  assert.deepEqual(filterRecentWork(projection.items, '待授权'), [selected.item])
  assert.deepEqual(filterRecentWork(projection.items, '其他目录'), [])
  assert.equal(filterRecentWork(projection.items, '  ').length, items.length)
  assert.equal(projectionFromEnvelope({ ok: true }), null)
  assert.equal(workSelection({ ...projection, items: [] }, false).missing, true)
  assert.equal(workSelection({ ...projection, items: [] }, true).missing, false)
})

test('drafts and unrelated tasks cannot inherit approvals, while active grants remain revocable', () => {
  const permission = { workItemId: item.id, id: 'ask', attemptId: 'a2' }
  const grant = { ...permission, id: 'grant', grantStatus: 'active' }
  const projection = normalizeWorkProjection({
    items: [{ ...item, attemptId: 'a2' }], selectedWorkItemId: item.id, permissionRequest: permission,
    activePermissionGrants: [grant, { ...grant, id: 'other-grant', workItemId: 'other' },
      { ...grant, id: 'expired', attemptId: 'a1' }],
  })
  assert.equal(workSelection(projection, false).request.id, 'ask')
  assert.equal(workSelection({ ...projection, items: [item] }, false).request, null)
  const draft = workSelection(projection, true)
  assert.equal(draft.request, null)
  assert.deepEqual(draft.grants, [])
  for (const request of [null, { ...permission, workItemId: 'other' }, { ...permission, attemptId: 'a1' }]) {
    const selected = workSelection({ ...projection, permissionRequest: request }, false)
    assert.equal(selected.request, null)
    assert.deepEqual(selected.grants.map(g => g.id), ['grant'])
  }
})

test('show configured agent and model only for active providers', () => {
  assert.equal(agent.label, 'DeepSeek Harness · 华为云 MaaS · model-x')
  assert.equal(agents.get('local').label, 'Local · another')
  assert.equal(agents.has('disabled'), false)
})

test('history keeps completed turns and allows only the latest successful attached session', () => {
  const view = desktopWorkView(item, detail, undefined, agent)
  assert.deepEqual(view.history, [first])
  assert.equal(view.instruction, 'second')
  assert.equal(view.answer, 'final')
  assert.equal(view.canAmend, true)
  assert.equal(desktopWorkView(item, { ...detail, workspaceTrusted: false }, undefined, agent).needsTrust, true)
  for (const other of [{ state: 'accepted' }, { execution: 'running' }, { currentRunId: 'r1' }, { workspaceExists: false }]) {
    assert.equal(desktopWorkView({ ...item, ...other }, detail, undefined, agent).canAmend, false)
  }
  assert.equal(desktopWorkView(item, detail, undefined, agents.get('local')).canAmend, false)
  assert.equal(desktopWorkView(item, { id: item.id, attempts: [{ ...attempt, metadata: {} }] }, undefined, agent).canAmend, false)
})

test('streaming a new turn never duplicates the last answer or leaks another task into a draft', () => {
  const live = { run_id: 'r3', task: 'third', partial_result: 'partial' }
  const view = desktopWorkView({ ...item, currentRunId: 'r3', execution: 'running' }, detail, live, agent)
  assert.equal(view.answer, 'partial')
  assert.deepEqual(view.history, [first, attempt])
  for (const selected of [undefined, { id: 'other', currentRunId: 'r4' }]) {
    const draft = desktopWorkView(selected, detail, live, agent)
    assert.equal(draft.answer, '')
    assert.equal(draft.instruction, '')
    assert.deepEqual(draft.history, [])
  }
})

test('a delayed run snapshot retains new chunks and the final reply without duplicates', () => {
  const snapshot = { run_id: 'r3', status: 'running', event_sequence: 20, partial_result: 'already read' }
  const chunk = { sequence: 21, type: 'assistant.delta', payload: { text: ' plus new text' } }
  const later = appendWorkEvent(snapshot, chunk)
  assert.equal(appendWorkEvent(later, chunk), later)
  assert.equal(mergeWorkRun(later, snapshot).partial_result, 'already read plus new text')
  const terminal = appendWorkEvent(later, {
    sequence: 22, type: 'run.finished', payload: { result: 'Final answer' },
  })
  assert.equal(mergeWorkRun(terminal, snapshot).result, 'Final answer')
  assert.equal(mergeWorkRun(terminal, snapshot).status, 'done')
  assert.equal(appendWorkEvent(terminal, {
    sequence: 23, type: 'tool.result', payload: { result: 'Diagnostic only' },
  }).result, 'Final answer')
})

test('long streamed text survives trimming the event history', () => {
  let run = { run_id: 'r3', status: 'running' }
  for (let sequence = 1; sequence <= 450; sequence++) {
    run = appendWorkEvent(run, { sequence, type: 'assistant.delta', payload: { text: sequence === 1 ? 'START' : '.' } })
  }
  assert.equal(run.events.length, 260)
  assert.equal(run.partial_result, 'START' + '.'.repeat(449))
})

test('new-task drafts and multiple work items use separate storage entries', () => {
  assert.equal(new Set(['new', 'work-a', 'work-b'].map(workDraftStorageKey)).size, 3)
})

test('an unconfirmed stop keeps the task active and permits a second request', () => {
  const initial = { run_id: 'r3', status: 'running' }
  const event = { type: 'run.status', payload: { status: 'running', liveness: 'cancel_pending' } }
  const pending = appendWorkEvent(initial, {
    ...event, sequence: 1, metadata: { cancellation: { in_flight: true } },
  })
  assert.equal(workCancellationState(pending, ''), 'pending')
  const unconfirmed = appendWorkEvent(pending, {
    ...event, sequence: 2, metadata: { cancellation: { in_flight: false } },
  })
  assert.equal(unconfirmed.status, 'running')
  assert.equal(workCancellationState(unconfirmed, ''), 'unconfirmed')
  const stopped = appendWorkEvent(unconfirmed, { type: 'run.cancelled', sequence: 3 })
  assert.equal(workCancellationState(stopped, 'cancel_pending'), 'idle')
})
