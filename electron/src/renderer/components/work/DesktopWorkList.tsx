import { memo, useEffect, useRef, useState } from 'react'
import FluentIcon from '../FluentIcon'
import type { WorkDockItem } from './types'
import { desktopWorkStatus, filterRecentWork, needsWorkApproval, workFolderName } from './workProjection'

interface Props {
  items: WorkDockItem[]
  selected?: string
  disabled: boolean
  onSelect: (item: WorkDockItem) => void
}

export default memo(function DesktopWorkList({ items, selected, disabled, onSelect }: Props) {
  const [query, setQuery] = useState('')
  const [onlyPending, setOnlyPending] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const pending = items.filter(needsWorkApproval)
  const visible = onlyPending ? pending : filterRecentWork(items, query)
  const showSelection = visible.some(item => item.id === selected)

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f' || event.isComposing) return
      event.preventDefault()
      search.current?.select()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])

  useEffect(() => {
    if (showSelection) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
    else if (list.current) list.current.scrollTop = 0
  }, [selected, showSelection, query, onlyPending])

  return <>
    <div className="secretary-work-filter">
      <FluentIcon name="MemorySearch" />
      <input ref={search} type="search" value={query} placeholder="搜索最近任务"
        aria-label="搜索最近任务" title="按任务、项目、目录或状态搜索（Ctrl + F）"
        onChange={event => { setQuery(event.target.value); setOnlyPending(false) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape' && (query || onlyPending)) {
            event.preventDefault()
            event.stopPropagation()
            setQuery('')
            setOnlyPending(false)
          }
          if (event.key === 'Enter' && !disabled && visible.length === 1) onSelect(visible[0])
        }} />
    </div>
    <div className="secretary-work-count">
      <h2>{query.trim() || onlyPending ? '匹配' : '最近'} {visible.length}</h2>
      {(pending.length > 0 || onlyPending) && <button type="button" aria-pressed={onlyPending}
        onClick={() => { setQuery(''); setOnlyPending(!onlyPending) }}>
        {onlyPending ? '显示全部' : '待授权 ' + pending.length}
      </button>}
    </div>
    <div className="secretary-work-list" ref={list}>
      {visible.map(item => {
        const folder = workFolderName(item)
        return <button key={item.id} type="button" aria-current={selected === item.id ? 'true' : undefined}
          disabled={disabled} onClick={() => onSelect(item)}
          title={[item.title, item.workspacePath || folder].filter(Boolean).join('\n')}
          data-status={needsWorkApproval(item) ? 'permission' : item.execution}>
          <span>{item.title}</span>
          <small><i />{desktopWorkStatus(item)}{folder && <span>{folder}</span>}</small>
        </button>
      })}
      {!visible.length && <p role="status">{onlyPending ? '授权已处理' : query.trim() ? '没有匹配的任务' : '暂无任务'}</p>}
    </div>
  </>
})
