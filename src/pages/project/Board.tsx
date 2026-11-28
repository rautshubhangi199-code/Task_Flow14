import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { ArrowLeft, ArrowRight, Check, ChevronDown, MoreHorizontal, Pencil, Plus, Search, Settings, Trash2, X, Zap } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useCurrentUser } from '../../store/hooks'
import { useUi } from '../../store/uiStore'
import { useProject } from './projectContext'
import { commentService, workItemService, workMetaService } from '../../services/api'
import { ensureCatalog, statusIdForName } from '../../services/catalog'
import { ISSUE_TYPES, PRIORITIES, STATUSES, TEAMS, type Status, type User, type WorkItem } from '../../types'
import { Avatar, Dropdown, MenuItem, Modal, PriorityIcon, ProgressBar, StatusBadge, TypeIcon } from '../../components/ui'
import { StatusDropdown } from '../../components/StatusDropdown'
import { ALLOWED_PARENTS, formatDuration, fmtDate, isDone, parseDuration, timeAgo, todayStr } from '../../lib/utils'
import { BacklogFilterBar, useBacklogFilter } from './BacklogFilter'
import { WorkItemDrawer } from '../../components/WorkItemDrawer'

export default function Board() {
  const project = useProject()
  const allItems = useStore((s) => s.items)
  const users = useStore((s) => s.users)
  const sprints = useStore((s) => s.sprints)
  const openCreate = useUi((s) => s.openCreateItem)
  const projectSprints = sprints.filter((s) => s.projectId === project.id)
  const activeSprint = projectSprints.find((s) => s.state === 'active')
  const [q, setQ] = useState('')
  const [groupBy, setGroupBy] = useState<'none' | 'assignee'>('none')
  const [sprintId, setSprintId] = useState(activeSprint?.id ?? 'all')
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedIssueId = searchParams.get('selectedIssue')
  const [columnOrder, setColumnOrder] = useState<string[]>(() => [...STATUSES])
  const [editingCol, setEditingCol] = useState<string | null>(null)
  const [addStatusOpen, setAddStatusOpen] = useState(false)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))
  const filter = useBacklogFilter()
  const me = useCurrentUser()
  const isAdmin = me?.role === 'Admin'

  useEffect(() => {
    void ensureCatalog()
  }, [])

  const members = users
  const projectItems = useMemo(() => allItems.filter((i) => i.projectId === project.id), [allItems, project.id])
  const filterCount = filter.filterCount

  const items = useMemo(() => {
    const ql = q.toLowerCase()
    return projectItems.filter((i) => {
      if (i.type === 'Epic') return false
      if (sprintId !== 'all' && i.sprintId !== sprintId) return false
      if (ql && !i.summary.toLowerCase().includes(ql) && !i.id.toLowerCase().includes(ql)) return false
      return filter.matches(i)
    })
  }, [projectItems, sprintId, q, filter.matches])

  const lanes = groupBy === 'assignee'
    ? [...members.map((u) => ({ id: u.id, name: u.name, user: u })), { id: 'none', name: 'Unassigned', user: undefined }].filter((l) => items.some((i) => (i.assigneeId ?? 'none') === l.id))
    : [{ id: 'all', name: '', user: undefined }]

  const extraAvatars = Math.max(0, members.length - 5)
  const shownMembers = members.slice(0, 5)

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return
    const [lane, status] = String(e.over.id).split('::')
    const item = allItems.find((i) => i.id === e.active.id)
    if (!item) return
    const patch: Partial<WorkItem> = {}
    if (item.status !== status) patch.status = status as Status
    if (groupBy === 'assignee' && (item.assigneeId ?? 'none') !== lane) patch.assigneeId = lane === 'none' ? null : lane
    if (Object.keys(patch).length) workItemService.update(item.id, patch)
  }

  const clearFilters = filter.clearFilters

  const openItem = (id: string) => setSearchParams({ selectedIssue: id })
  const closeIssue = () => {
    searchParams.delete('selectedIssue')
    setSearchParams(searchParams)
  }

  const sprintForCreate = sprintId === 'all' ? activeSprint?.id : sprintId

  const renameColumn = (from: string, to: string) => {
    const name = to.trim()
    setEditingCol(null)
    if (!name || name === from || columnOrder.includes(name)) return
    const id = statusIdForName(from, project.id) ?? statusIdForName(from)
    if (id) workMetaService.updateStatus(id, { name })
    projectItems.filter((i) => i.status === from).forEach((i) => workItemService.update(i.id, { status: name as Status }))
    setColumnOrder((cols) => cols.map((c) => (c === from ? name : c)))
  }

  const moveColumn = (status: string, dir: -1 | 1) => {
    setColumnOrder((cols) => {
      const i = cols.indexOf(status)
      const j = i + dir
      if (i < 0 || j < 0 || j >= cols.length) return cols
      const next = [...cols]
      const tmp = next[i]
      next[i] = next[j]
      next[j] = tmp
      return next
    })
  }

  const addStatus = (name: string) => {
    const n = name.trim()
    if (!n || columnOrder.includes(n)) return
    workMetaService.createStatus(n, project.id)
    setColumnOrder((cols) => [...cols, n])
    setAddStatusOpen(false)
  }

  const knownStatuses = useMemo(() => {
    const set = new Set<string>([...STATUSES, ...columnOrder])
    for (const i of projectItems) set.add(i.status)
    return [...set]
  }, [columnOrder, projectItems])

  const deleteColumn = (status: string) => {
    if (!confirm(`Delete status "${status}"? Work items will move to an adjacent column.`)) return
    const id = statusIdForName(status, project.id) ?? statusIdForName(status)
    if (id) workMetaService.removeStatus(id)
    const i = columnOrder.indexOf(status)
    const fallback = (columnOrder[i - 1] ?? columnOrder[i + 1] ?? 'To Do') as Status
    projectItems.filter((item) => item.status === status).forEach((item) => workItemService.update(item.id, { status: fallback }))
    setColumnOrder((cols) => cols.filter((c) => c !== status))
  }

  return (
    <div className="flex h-full min-h-0">
    <div className="flex min-w-0 flex-1 flex-col p-4">
      <div className="mb-3 flex flex-nowrap items-center gap-2 overflow-x-auto">
        <div className="relative w-52">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className="input pl-8" placeholder="Search board" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <BacklogFilterBar users={users} projectItems={projectItems} showAvatars={false} {...filter.panelProps} />
        <div className="flex -space-x-1">
          {shownMembers.map((u) => (
            <button key={u.id} title={u.name} onClick={() => filter.setAssigneeFilter((f) => (f.includes(u.id) ? f.filter((x) => x !== u.id) : [...f, u.id]))} className={clsx('rounded-full ring-2', filter.assigneeFilter.includes(u.id) ? 'ring-brand-600' : 'ring-white')}>
              <Avatar user={u} size={28} />
            </button>
          ))}
          {extraAvatars > 0 && <span className="flex h-7 items-center rounded-full bg-slate-100 px-1.5 text-xs text-slate-600 ring-2 ring-white">+{extraAvatars}</span>}
        </div>
        {filterCount > 0 && <button className="text-sm text-slate-600 hover:underline" onClick={clearFilters}>Clear filters</button>}
        <label className="flex items-center gap-2 text-sm">
          <span className="text-slate-600">Group</span>
          <select className="input w-32" value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'none' | 'assignee')}>
            <option value="none">None</option>
            <option value="assignee">Assignee</option>
          </select>
        </label>
        <select className="input ml-auto w-56" value={sprintId} onChange={(e) => setSprintId(e.target.value)}>
          <option value="all">All work items</option>
          {projectSprints.filter((s) => s.state !== 'completed').map((s) => (
            <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : ''}</option>
          ))}
        </select>
        <button
          type="button"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[3px] px-2 text-[13px] text-[#42526e] hover:bg-[#f4f5f7]"
          title="Configure"
          onClick={() => navigate(`/projects/${project.key}/settings/work-types`)}
        >
          <Settings size={16} /> Configure
        </button>
      </div>

      <DndContext
        sensors={sensors}
        autoScroll={false}
        onDragEnd={onDragEnd}
      >
        <div className="flex min-h-0 flex-1">
          <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden">
            {lanes.map((lane) => (
              <div key={lane.id} className={clsx('flex h-full min-h-0 flex-col', groupBy === 'assignee' && 'mb-4 h-[min(100%,28rem)]')}>
                {groupBy === 'assignee' && (
                  <div className="mb-2 flex shrink-0 items-center gap-2 text-sm font-medium">
                    <Avatar user={lane.user} size={20} /> {lane.name}
                  </div>
                )}
                <div className="flex min-h-0 flex-1 items-stretch gap-3">
                  {columnOrder.map((s, colIdx) => {
                    const colItems = items.filter((i) => i.status === s && (lane.id === 'all' || (i.assigneeId ?? 'none') === lane.id))
                    return (
                      <Column
                        key={s}
                        id={`${lane.id}::${s}`}
                        status={s as Status}
                        count={colItems.length}
                        items={colItems}
                        allItems={projectItems}
                        columnOrder={columnOrder}
                        editing={editingCol === s}
                        canMoveLeft={colIdx > 0}
                        canMoveRight={colIdx < columnOrder.length - 1}
                        onOpen={openItem}
                        onCreate={() => openCreate({ projectId: project.id, status: s as Status, sprintId: sprintForCreate ?? null, type: 'Task' })}
                        onStartEdit={() => setEditingCol(s)}
                        onSaveEdit={(name) => renameColumn(s, name)}
                        onCancelEdit={() => setEditingCol(null)}
                        onMoveLeft={() => moveColumn(s, -1)}
                        onMoveRight={() => moveColumn(s, 1)}
                        onDelete={() => deleteColumn(s)}
                        isAdmin={isAdmin}
                      />
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          {isAdmin && (
            <button
              type="button"
              className="mt-8 mr-1 ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 shadow-sm hover:bg-slate-50 hover:text-slate-800"
              title="Add a status"
              aria-label="Add a status"
              onClick={() => setAddStatusOpen(true)}
            >
              <Plus size={20} />
            </button>
          )}
        </div>
      </DndContext>

      <AddStatusDialog
        open={addStatusOpen}
        used={columnOrder}
        options={knownStatuses}
        onClose={() => setAddStatusOpen(false)}
        onSubmit={addStatus}
      />
    </div>
    {selectedIssueId && (() => {
      const opened = allItems.find((i) => i.id === selectedIssueId)
      return opened && (opened.type === 'Task' || opened.type === 'Story' || opened.type === 'Bug')
        ? <WorkItemDrawer itemId={selectedIssueId} onClose={closeIssue} />
        : null
    })()}
    </div>
  )
}

function AddStatusDialog({
  open,
  used,
  options,
  onClose,
  onSubmit,
}: {
  open: boolean
  used: string[]
  options: string[]
  onClose: () => void
  onSubmit: (name: string) => void
}) {
  const [q, setQ] = useState('')
  const [listOpen, setListOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    setQ('')
    setListOpen(false)
  }, [open])
  const unused = options.filter((s) => !used.includes(s))
  const matches = unused.filter((s) => s.toLowerCase().includes(q.trim().toLowerCase()))
  const name = q.trim()
  const canSubmit = Boolean(name) && !used.includes(name)
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a status"
      width={480}
      footer={
        <>
          <button type="button" className="btn-default" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn-primary disabled:opacity-40"
            disabled={!canSubmit}
            onClick={() => onSubmit(name)}
          >
            Submit
          </button>
        </>
      }
    >
      <p className="mb-4 text-sm text-slate-600">
        A status shows the progression of work. Add an existing status or type to create a new one.
      </p>
      <label className="mb-1 block text-sm font-medium text-slate-700">Status name</label>
      <div className="relative">
        <input
          autoFocus
          className="input pr-9"
          placeholder="Search or create"
          value={q}
          onChange={(e) => { setQ(e.target.value); setListOpen(true) }}
          onFocus={() => setListOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) onSubmit(name)
            if (e.key === 'Escape') onClose()
          }}
        />
        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
        {listOpen && (
          <div className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg">
            {matches.map((s) => (
              <button
                key={s}
                type="button"
                className="flex w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                onClick={() => { setQ(s); setListOpen(false) }}
              >
                {s}
              </button>
            ))}
            {name && !used.includes(name) && !matches.some((s) => s.toLowerCase() === name.toLowerCase()) && (
              <button
                type="button"
                className="flex w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                onClick={() => { setListOpen(false); onSubmit(name) }}
              >
                Create “{name}”
              </button>
            )}
            {matches.length === 0 && !name && (
              <div className="px-3 py-2 text-sm text-slate-400">No unused statuses</div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}

function Column({
  id, status, count, items, allItems, columnOrder, editing, canMoveLeft, canMoveRight,
  onOpen, onCreate, onStartEdit, onSaveEdit, onCancelEdit, onMoveLeft, onMoveRight, onDelete, isAdmin,
}: {
  id: string
  status: Status
  count: number
  items: WorkItem[]
  allItems: WorkItem[]
  columnOrder: string[]
  editing: boolean
  canMoveLeft: boolean
  canMoveRight: boolean
  onOpen: (id: string) => void
  onCreate: () => void
  onStartEdit: () => void
  onSaveEdit: (name: string) => void
  onCancelEdit: () => void
  onMoveLeft: () => void
  onMoveRight: () => void
  onDelete: () => void
  isAdmin: boolean
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const [draft, setDraft] = useState(status)
  useEffect(() => { setDraft(status) }, [status])
  return (
    <div className="flex h-full w-[260px] shrink-0 flex-col">
      <div className="mb-2 flex shrink-0 items-center gap-2 px-1">
        {editing && isAdmin ? (
          <input
            autoFocus
            className="h-7 min-w-0 flex-1 rounded border-2 border-[#4c9aff] px-1.5 text-sm font-medium text-slate-800 outline-none"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSaveEdit(draft)
              if (e.key === 'Escape') onCancelEdit()
            }}
            onBlur={() => onSaveEdit(draft)}
          />
        ) : (
          <span className="text-sm font-medium text-slate-700">{status}</span>
        )}
        <span className="text-xs text-slate-500">{count}</span>
        {isAdmin && (
        <div className="ml-auto">
          <Dropdown
            align="right"
            trigger={(open) => (
              <button
                type="button"
                className={clsx('rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700', open && 'bg-slate-200 text-slate-700')}
                title="More"
                aria-label="Column actions"
              >
                <MoreHorizontal size={16} />
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuItem onClick={() => { onStartEdit(); close() }}>
                  <Pencil size={14} className="text-slate-500" />
                  Edit
                </MenuItem>
                <MenuItem onClick={() => { if (canMoveLeft) onMoveLeft(); close() }}>
                  <ArrowLeft size={14} className="text-slate-500" />
                  <span className={clsx(!canMoveLeft && 'text-slate-400')}>Move left</span>
                </MenuItem>
                <MenuItem onClick={() => { if (canMoveRight) onMoveRight(); close() }}>
                  <ArrowRight size={14} className="text-slate-500" />
                  <span className={clsx(!canMoveRight && 'text-slate-400')}>Move right</span>
                </MenuItem>
                <MenuItem danger onClick={() => { onDelete(); close() }}>
                  <Trash2 size={14} />
                  Delete
                </MenuItem>
              </>
            )}
          </Dropdown>
        </div>
        )}
      </div>
      <div ref={setNodeRef} className={clsx('flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-lg p-1', isOver ? 'bg-brand-50 ring-2 ring-brand-200' : 'bg-slate-100')}>
        {items.map((i) => <Card key={i.id} item={i} allItems={allItems} columnOrder={columnOrder} onOpen={onOpen} isAdmin={isAdmin} />)}
        <button className="flex h-8 items-center justify-center rounded-md text-slate-400 hover:bg-white hover:text-slate-700" onClick={onCreate}><Plus size={16} /></button>
      </div>
    </div>
  )
}

function Card({ item, allItems, columnOrder, onOpen, isAdmin }: { item: WorkItem; allItems: WorkItem[]; columnOrder: string[]; onOpen: (id: string) => void; isAdmin: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: item.id, disabled: false })
  const navigate = useNavigate()
  const project = useProject()
  const users = useStore((s) => s.users)
  const assignee = users.find((u) => u.id === item.assigneeId)
  const parent = allItems.find((i) => i.id === item.parentId)
  const epics = allItems.filter((i) => i.projectId === item.projectId && i.type === 'Epic')
  const idx = columnOrder.indexOf(item.status)
  const leftStatus = idx > 0 ? (columnOrder[idx - 1] as Status) : null
  const rightStatus = idx >= 0 && idx < columnOrder.length - 1 ? (columnOrder[idx + 1] as Status) : null
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(item.summary)
  const saveEdit = () => {
    const next = draft.trim()
    if (!next) return
    if (next !== item.summary) workItemService.update(item.id, { summary: next })
    setEditing(false)
  }
  const cancelEdit = () => {
    setDraft(item.summary)
    setEditing(false)
  }
  return (
    <div ref={setNodeRef} {...(editing ? {} : { ...listeners, ...attributes })} className={clsx('group relative', isDragging && 'opacity-40')}>
      <div
        data-issue-key={item.id}
        onClick={() => { if (!editing) onOpen(item.id) }}
      >
        <CardView
          item={item}
          parent={parent}
          epics={epics}
          assignee={assignee}
          editing={editing}
          draft={draft}
          onDraft={setDraft}
          onSave={saveEdit}
          onCancel={cancelEdit}
        />
      </div>
      <div
        className={clsx('absolute right-1 top-1 z-20 flex items-center gap-0.5 rounded border border-slate-200 bg-white/95 p-0.5 shadow-sm', !editing && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {!editing && (
        <>
        <button
          type="button"
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          title="Edit"
          aria-label="Edit"
          onClick={() => { setDraft(item.summary); setEditing(true) }}
        >
          <Pencil size={16} />
        </button>
        <button
          type="button"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          title="Configure"
          aria-label="Configure"
          onClick={() => navigate(`/projects/${project.key}/settings/work-types?type=${item.type}`)}
        >
          <Settings size={14} /> Configure
        </button>
        </>
        )}
        <Dropdown
          align="right"
          trigger={(open) => (
            <button
              type="button"
              className={clsx('rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700', open && 'bg-slate-100 text-slate-700')}
              title="More"
              aria-label="More actions"
            >
              <MoreHorizontal size={16} />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem
                onClick={() => {
                  if (!leftStatus) return
                  workItemService.update(item.id, { status: leftStatus })
                  close()
                }}
              >
                <ArrowLeft size={14} className="text-slate-500" />
                <span className={clsx(!leftStatus && 'text-slate-400')}>Move left</span>
              </MenuItem>
              <MenuItem
                onClick={() => {
                  if (!rightStatus) return
                  workItemService.update(item.id, { status: rightStatus })
                  close()
                }}
              >
                <ArrowRight size={14} className="text-slate-500" />
                <span className={clsx(!rightStatus && 'text-slate-400')}>Move right</span>
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close()
                  navigate(`/projects/${project.key}/settings/work-types?type=${item.type}`)
                }}
              >
                <Settings size={14} className="text-slate-500" />
                Configure
              </MenuItem>
              <MenuItem
                danger
                onClick={() => {
                  if (!confirm(`Delete ${item.id}?`)) return
                  workItemService.remove(item.id)
                  close()
                }}
              >
                <Trash2 size={14} />
                Delete
              </MenuItem>
            </>
          )}
        </Dropdown>
      </div>
    </div>
  )
}

function epicSwatch(status: string) {
  if (status === 'Done' || status.toLowerCase().includes('done')) return 'bg-emerald-700'
  return 'bg-slate-400'
}

function CardView({
  item, parent, epics, assignee, editing, draft, onDraft, onSave, onCancel,
}: {
  item: WorkItem
  parent?: WorkItem
  epics: WorkItem[]
  assignee?: User
  editing?: boolean
  draft?: string
  onDraft?: (v: string) => void
  onSave?: () => void
  onCancel?: () => void
}) {
  const openCreate = useUi((s) => s.openCreateItem)
  const navigate = useNavigate()
  const [parentQ, setParentQ] = useState('')
  const [addingParent, setAddingParent] = useState(false)
  const [epicOpen, setEpicOpen] = useState(false)
  const [parentTip, setParentTip] = useState(false)
  const [parentTipPos, setParentTipPos] = useState({ top: 0, left: 0 })
  const epicBtnRef = useRef<HTMLButtonElement>(null)
  const epicMenuRef = useRef<HTMLDivElement>(null)
  const [epicPos, setEpicPos] = useState({ top: 0, left: 0 })
  const others = epics.filter((e) => e.id !== parent?.id)
  const filtered = (addingParent ? epics : others).filter((e) => {
    const q = parentQ.trim().toLowerCase()
    if (!q) return true
    return e.id.toLowerCase().includes(q) || e.summary.toLowerCase().includes(q)
  })
  const closeEpic = () => {
    setEpicOpen(false)
    setAddingParent(false)
    setParentQ('')
  }
  useEffect(() => {
    if (!epicOpen) return
    const el = epicBtnRef.current
    if (el) {
      const r = el.getBoundingClientRect()
      setEpicPos({ top: r.bottom + 4, left: r.left })
    }
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (epicBtnRef.current?.contains(t) || epicMenuRef.current?.contains(t)) return
      closeEpic()
    }
    document.addEventListener('mousedown', onDoc, true)
    return () => document.removeEventListener('mousedown', onDoc, true)
  }, [epicOpen])
  return (
    <div className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 pb-2.5 pt-3 shadow-sm">
      {editing ? (
        <div
          className="relative mb-4"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <textarea
            autoFocus
            className="w-full resize-none rounded border-2 border-[#0C66E4] bg-[#E9F2FF] px-2 py-1.5 text-[14px] leading-5 text-[#172B4D] outline-none"
            rows={Math.max(3, (draft ?? '').split('\n').length)}
            value={draft ?? item.summary}
            onChange={(e) => onDraft?.(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); onCancel?.() }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave?.() }
            }}
          />
          <div className="absolute -bottom-3 right-1 z-20 flex overflow-hidden rounded border border-slate-200 bg-white shadow-sm">
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-50"
              title="Save"
              aria-label="Save"
              onClick={onSave}
            >
              <Check size={14} />
            </button>
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center border-l border-slate-200 text-slate-600 hover:bg-slate-50"
              title="Cancel"
              aria-label="Cancel"
              onClick={onCancel}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      ) : (
        <div className="pr-[7.5rem] text-[14px] leading-5 text-[#172B4D] line-clamp-3">{item.summary}</div>
      )}
      {item.labels.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {item.labels.map((l) => <span key={l} className="rounded bg-teal-50 px-1.5 py-0.5 text-[11px] text-teal-800">{l}</span>)}
        </div>
      )}
      {parent && (
        <div
          className="mt-2"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            ref={epicBtnRef}
            type="button"
            className={clsx('inline-flex max-w-full items-center gap-1 rounded border border-emerald-600 bg-white px-1.5 py-[3px] text-[12px] text-[#172B4D] hover:bg-emerald-50', epicOpen && 'bg-emerald-50')}
            onMouseEnter={() => {
              const r = epicBtnRef.current?.getBoundingClientRect()
              if (r) setParentTipPos({ top: r.top - 6, left: r.left })
              setParentTip(true)
            }}
            onMouseLeave={() => setParentTip(false)}
            onClick={() => { setParentTip(false); setEpicOpen((o) => !o) }}
          >
            <span className="h-3 w-3 shrink-0 rounded-[2px] bg-emerald-700" />
            <span className="truncate">{parent.id} {parent.summary}</span>
            <ChevronDown size={14} className="shrink-0 text-slate-500" />
          </button>
          {parentTip && !epicOpen && createPortal(
            <div
              className="pointer-events-none fixed z-[90] -translate-y-full rounded bg-[#172B4D] px-2 py-1 text-[12px] font-medium text-white shadow-md"
              style={{ top: parentTipPos.top, left: parentTipPos.left }}
            >
              Parent: {parent.id} {parent.summary}
            </div>,
            document.body,
          )}
          {epicOpen && createPortal(
            <div
              ref={epicMenuRef}
              className="fixed z-[80] w-[280px] overflow-hidden rounded-md border border-slate-200 bg-white p-1 shadow-lg"
              style={{ top: epicPos.top, left: epicPos.left }}
            >
              {addingParent && (
                <input
                  autoFocus
                  className="input mb-1 py-1.5 text-sm"
                  placeholder="Search parent"
                  value={parentQ}
                  onChange={(e) => setParentQ(e.target.value)}
                />
              )}
              {!addingParent && (
                <button
                  type="button"
                  className="mb-1 flex w-full items-start gap-2 rounded px-2 py-2 text-left text-sm text-slate-800 ring-2 ring-[#0C66E4]"
                  onClick={closeEpic}
                >
                  <Zap size={16} className="mt-0.5 shrink-0 text-purple-600" fill="currentColor" />
                  <span className={clsx('mt-0.5 h-3.5 w-3.5 shrink-0 rounded-sm', epicSwatch(parent.status))} />
                  <span className="min-w-0 leading-snug">{parent.id} {parent.summary}</span>
                </button>
              )}
              {filtered.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className={clsx(
                    'flex w-full items-start gap-2 rounded px-2 py-2 text-left text-sm text-slate-800 hover:bg-[#E9F2FF]',
                    e.id === item.parentId && addingParent && 'bg-[#E9F2FF]',
                  )}
                  onClick={() => {
                    workItemService.update(item.id, { parentId: e.id })
                    closeEpic()
                  }}
                >
                  <Zap size={16} className="mt-0.5 shrink-0 text-purple-600" fill="currentColor" />
                  <span className={clsx('mt-0.5 h-3.5 w-3.5 shrink-0 rounded-sm', epicSwatch(e.status))} />
                  <span className="min-w-0 leading-snug">{e.id} {e.summary}</span>
                </button>
              ))}
              {addingParent && filtered.length === 0 && (
                <div className="px-2 py-2 text-sm text-slate-400">No epics</div>
              )}
              <div className="mt-1 border-t border-slate-200 py-1">
                <button
                  type="button"
                  className="w-full rounded px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                  onClick={() => {
                    try { sessionStorage.setItem('taskflow_attach_parent_of', item.id) } catch { /* ignore */ }
                    openCreate({ projectId: item.projectId, type: 'Epic' })
                    closeEpic()
                  }}
                >
                  Add parent
                </button>
                <button
                  type="button"
                  className="w-full rounded px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                    onClick={() => {
                      closeEpic()
                      navigate(`/browse/${parent.id}`)
                    }}
                >
                  View parent
                </button>
                <button
                  type="button"
                  className="w-full rounded px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                  onClick={() => {
                    workItemService.update(item.id, { parentId: null })
                    closeEpic()
                  }}
                >
                  Remove parent
                </button>
              </div>
            </div>,
            document.body,
          )}
        </div>
      )}
      <div className="mt-2.5 flex items-center gap-1.5">
        <TypeIcon type={item.type} size={16} />
        <span className="text-[12px] font-medium text-slate-500">{item.id}</span>
        <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded border border-slate-200 px-1 text-[12px] text-slate-400">
          {item.storyPoints != null ? item.storyPoints : '−'}
        </span>
        <Avatar user={assignee} size={24} />
      </div>
    </div>
  )
}

function IssuePopup({ id, onClose }: { id: string; onClose: () => void }) {
  const items = useStore((s) => s.items)
  const users = useStore((s) => s.users)
  const sprints = useStore((s) => s.sprints)
  const allComments = useStore((s) => s.comments)
  const allLogs = useStore((s) => s.worklogs)
  const me = useCurrentUser()
  const navigate = useNavigate()
  const projects = useStore((s) => s.projects)
  const item = items.find((i) => i.id === id)
  const project = projects.find((p) => p.id === item?.projectId)
  const comments = allComments.filter((c) => c.itemId === id)
  const logs = allLogs.filter((w) => w.itemId === id)
  const goConfigure = () => {
    onClose()
    navigate(`/projects/${project?.key ?? 'CP'}/settings/work-types?type=${item?.type}`)
  }
  const [body, setBody] = useState('')
  const [summary, setSummary] = useState(item?.summary ?? '')
  const [desc, setDesc] = useState(item?.description ?? '')
  const openedAt = useRef(performance.now())

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!item) return null

  const parent = items.find((i) => i.id === item.parentId)
  const parentChoices = items.filter((i) => i.projectId === item.projectId && i.id !== item.id && ALLOWED_PARENTS[item.type].includes(i.type))
  const projectSprints = sprints.filter((s) => s.projectId === item.projectId && (s.state !== 'completed' || s.id === item.sprintId))
  const members = users
  const children = items.filter((i) => i.parentId === item.id)
  const childLogged = allLogs.filter((w) => children.some((c) => c.id === w.itemId)).reduce((a, w) => a + w.minutes, 0)
  const ownLogged = logs.reduce((a, w) => a + w.minutes, 0)
  const totalLogged = ownLogged + childLogged
  const update = (patch: Partial<WorkItem>) => workItemService.update(item.id, patch)

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-10"
      onMouseDown={() => {
        if (performance.now() - openedAt.current < 400) return
        onClose()
      }}
    >
      <div className="flex h-[min(900px,calc(100vh-5rem))] max-h-[calc(100vh-5rem)] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2">
          <TypeIcon type={item.type} size={16} />
          <span className="text-sm font-medium text-slate-600">{item.id}</span>
          {parent && (
            <span className="ml-2 flex items-center gap-1 text-xs text-slate-500">
              <TypeIcon type={parent.type} size={12} /> {parent.id}
            </span>
          )}
          <Link to={`/browse/${item.id}`} className="ml-3 text-xs text-brand-700 hover:underline">Open in full view</Link>
          <button
            type="button"
            className="ml-auto flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            onClick={goConfigure}
          >
            <Settings size={14} /> Configure
          </button>
          <button className="rounded p-1 text-slate-500 hover:bg-slate-100" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[1fr_300px] overflow-hidden">
          <div className="min-w-0 space-y-4 overflow-y-auto p-5">
            <input
              className="w-full border-0 text-xl font-semibold outline-none"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onBlur={() => { if (summary.trim() && summary.trim() !== item.summary) update({ summary: summary.trim() }) }}
            />
            <div>
              <div className="mb-1 text-sm font-semibold">Description</div>
              <textarea
                className="input min-h-28"
                placeholder="Add a description…"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                onBlur={() => { if (desc !== item.description) update({ description: desc }) }}
              />
            </div>
            <div>
              <div className="mb-2 text-sm font-semibold">Comments</div>
              <div className="space-y-3">
                {comments.map((c) => {
                  const u = users.find((x) => x.id === c.authorId)
                  return (
                    <div key={c.id} className="flex gap-2">
                      <Avatar user={u} size={28} />
                      <div>
                        <div className="text-xs text-slate-500"><span className="font-medium text-slate-700">{u?.name}</span> · {timeAgo(c.createdAt)}</div>
                        <div className="text-sm">{c.body}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="mt-3 flex gap-2">
                <Avatar user={me} size={28} />
                <div className="flex-1">
                  <textarea className="input min-h-14" placeholder="Add a comment…" value={body} onChange={(e) => setBody(e.target.value)} />
                  {body.trim() && (
                    <div className="mt-1 flex gap-2">
                      <button className="btn-primary" onClick={() => { commentService.add(item.id, body.trim()); setBody('') }}>Save</button>
                      <button className="btn-subtle" onClick={() => setBody('')}>Cancel</button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          <aside className="flex min-h-0 flex-col border-l border-slate-100 bg-slate-50">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Details</h3>
              <button
                type="button"
                className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                title="Configure fields"
                onClick={goConfigure}
              >
                <Settings size={15} /> Configure
              </button>
            </div>
            <Field label="Status">
              <StatusDropdown
                value={item.status}
                onChange={(s) => update({ status: s })}
                projectKey={project?.key}
                variant="select"
              />
            </Field>
            <Field label="Assignee">
              <div className="flex items-center gap-2">
                <Avatar user={users.find((u) => u.id === item.assigneeId)} size={22} />
                <select className="input py-1" value={item.assigneeId ?? ''} onChange={(e) => update({ assigneeId: e.target.value || null })}>
                  <option value="">Unassigned</option>
                  {members.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </div>
              {me && item.assigneeId !== me.id && (
                <button type="button" className="mt-0.5 text-xs text-brand-600 hover:underline" onClick={() => update({ assigneeId: me.id })}>Assign to me</button>
              )}
            </Field>
            <Field label="Reporter">
              <select className="input py-1" value={item.reporterId} onChange={(e) => update({ reporterId: e.target.value })}>
                {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <div className="flex items-center gap-1">
                <PriorityIcon priority={item.priority} />
                <select className="input py-1" value={item.priority} onChange={(e) => update({ priority: e.target.value as WorkItem['priority'] })}>
                  {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            </Field>
            <Field label="Labels">
              <input
                className="input py-1"
                defaultValue={item.labels.join(', ')}
                placeholder="None"
                onBlur={(e) => update({ labels: e.target.value.split(',').map((l) => l.trim()).filter(Boolean) })}
              />
            </Field>
            <Field label="Parent">
              {item.type === 'Epic' ? <span className="text-slate-400">Epics have no parent</span> : (
                <select className="input py-1" value={item.parentId ?? ''} onChange={(e) => update({ parentId: e.target.value || null })}>
                  {item.type !== 'Subtask' && <option value="">None</option>}
                  {parentChoices.map((p) => <option key={p.id} value={p.id}>{p.id} {p.summary}</option>)}
                </select>
              )}
            </Field>
            <Field label="Start date">
              <input type="date" className="input py-1" value={item.startDate ?? ''} onChange={(e) => update({ startDate: e.target.value || null })} />
            </Field>
            <Field label="Due date">
              <input type="date" className={clsx('input py-1', item.dueDate && item.dueDate < todayStr() && !isDone(item.status) && 'border-red-400 text-red-600')} value={item.dueDate ?? ''} onChange={(e) => update({ dueDate: e.target.value || null })} />
            </Field>
            <Field label="Team">
              <select className="input py-1" value={item.team ?? ''} onChange={(e) => update({ team: e.target.value || null })}>
                <option value="">None</option>
                {TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Sprint">
              <select className="input py-1" value={item.sprintId ?? ''} onChange={(e) => update({ sprintId: e.target.value || null })}>
                <option value="">None (backlog)</option>
                {projectSprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : ''}</option>)}
              </select>
            </Field>
            <Field label="Story points">
              <input
                className="input py-1"
                defaultValue={item.storyPoints?.toString() ?? ''}
                placeholder="None"
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v && (Number.isNaN(Number(v)) || Number(v) < 0)) return
                  update({ storyPoints: v ? Number(v) : null })
                }}
              />
            </Field>
            <Field label="Original estimate">
              <input
                className="input py-1"
                defaultValue={item.originalEstimate ? formatDuration(item.originalEstimate) : ''}
                placeholder="e.g. 1d 4h"
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v && parseDuration(v) === null) return
                  update({ originalEstimate: v ? parseDuration(v) : null })
                }}
              />
            </Field>
            <Field label="Time tracking">
              <ProgressBar value={item.originalEstimate ? (totalLogged / item.originalEstimate) * 100 : totalLogged ? 100 : 0} color={item.originalEstimate && totalLogged > item.originalEstimate ? 'bg-amber-500' : 'bg-brand-600'} />
              <div className="mt-0.5 text-xs text-slate-500">{formatDuration(totalLogged)} logged{item.originalEstimate ? ` of ${formatDuration(item.originalEstimate)}` : ''}{childLogged ? ' (incl. children)' : ''}</div>
            </Field>
            </div>
            <div className="flex shrink-0 flex-col gap-2 border-t border-slate-200 bg-white px-4 py-2.5">
              <div className="text-xs text-slate-500">
                <div>Created {fmtDate(item.createdAt, 'dd MMM yyyy, HH:mm')}</div>
                <div>Updated {timeAgo(item.updatedAt)}</div>
              </div>
              <button
                type="button"
                className="flex w-full items-center justify-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                onClick={goConfigure}
              >
                <Settings size={14} /> Configure
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      {children}
    </div>
  )
}
