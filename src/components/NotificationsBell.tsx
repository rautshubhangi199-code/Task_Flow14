import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { Bell, ExternalLink, Flag, Layers, MoreHorizontal } from 'lucide-react'
import { useStore } from '../store/useStore'
import { useCurrentUser, usePersonalSettings } from '../store/hooks'
import { notificationService } from '../services/api'
import { pkOf } from '../services/catalog'
import { Avatar, Dropdown, TypeIcon } from './ui'
import { timeAgo } from '../lib/utils'
import type { AppNotification, WorkItem } from '../types'

function sameUser(
  a: string | null | undefined,
  b: string | null | undefined,
  users?: { id: string; email: string }[],
) {
  if (!a || !b) return false
  if (a === b) return true
  const pa = pkOf('user', a)
  const pb = pkOf('user', b)
  if (pa != null && pb != null && pa === pb) return true
  if (pa != null && String(pa) === String(b)) return true
  if (pb != null && String(pb) === String(a)) return true
  if (users?.length) {
    const ua = users.find((u) => u.id === a)
    const ub = users.find((u) => u.id === b)
    if (ua?.email && ub?.email && ua.email.toLowerCase() === ub.email.toLowerCase()) return true
  }
  return false
}

function actorFromMessage(message: string) {
  const m = message.match(/^(.+?) assigned /i)
  return m?.[1]?.trim() || 'Someone'
}

function assignedLabel(item?: WorkItem) {
  if (!item) return 'a work item'
  if (item.type === 'Bug') return 'a bug'
  if (item.type === 'Story') return 'a story'
  if (item.type === 'Epic') return 'an epic'
  if (item.type === 'Subtask') return 'a subtask'
  return 'a task'
}

export function NotificationsBell() {
  const all = useStore((s) => s.notifications)
  const items = useStore((s) => s.items)
  const users = useStore((s) => s.users)
  const me = useCurrentUser()
  const meId = me?.id
  const settings = usePersonalSettings()
  const navigate = useNavigate()
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [tab, setTab] = useState<'direct' | 'watching'>('direct')

  useEffect(() => {
    if (!meId) return
    void notificationService.list(meId).catch(() => {})
    const onFocus = () => { void notificationService.list(meId).catch(() => {}) }
    window.addEventListener('focus', onFocus)
    const t = window.setInterval(() => { void notificationService.list(meId).catch(() => {}) }, 15000)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.clearInterval(t)
    }
  }, [meId])

  const mine = useMemo(() => {
    if (!meId) return []
    const mePk = pkOf('user', meId)
    const assignedToMe = (assigneeId: string | null | undefined) =>
      sameUser(assigneeId, meId, users) || (mePk != null && String(mePk) === String(assigneeId))

    const fromStore = all.filter((n) => {
      const forMe = sameUser(n.userId, meId, users) || (mePk != null && String(mePk) === String(n.userId))
      if (!forMe) return false
      if (n.type === 'assigned') return true
      return settings.inAppEnabled ? (settings.inApp[n.type] ?? true) : false
    })

    // Always surface every locally known item assigned to this user.
    const fromItems: AppNotification[] = items
      .filter((i) => assignedToMe(i.assigneeId) && i.type !== 'Epic')
      .map((item) => {
        const existing = fromStore.find((n) => n.type === 'assigned' && n.itemId === item.id)
        if (existing) return existing
        const assigner = users.find((u) => u.id === item.reporterId)
        return {
          id: `n-assign-${item.id}-${meId}`,
          userId: meId,
          type: 'assigned' as const,
          message: `${assigner?.name ?? 'Someone'} assigned ${item.id} "${item.summary}" to you`,
          itemId: item.id,
          createdAt: item.updatedAt || item.createdAt,
          read: false,
        }
      })

    const byItem = new Map<string, AppNotification>()
    const other: AppNotification[] = []
    for (const n of [...fromStore, ...fromItems]) {
      if (n.type === 'assigned' && n.itemId) {
        const prev = byItem.get(n.itemId)
        if (!prev || (!n.read && prev.read)) byItem.set(n.itemId, { ...n, userId: meId })
      } else {
        other.push(n)
      }
    }
    return [...byItem.values(), ...other].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [all, meId, settings, users, items])

  const assignedAll = mine.filter((n) => n.type === 'assigned')
  const assignedUnread = assignedAll.filter((n) => !n.read).length
  const badgeCount = assignedUnread > 0 ? assignedUnread : assignedAll.length

  const shown = useMemo(() => {
    let list = mine
    if (unreadOnly) list = list.filter((n) => !n.read)
    if (tab === 'direct') {
      const direct = list.filter((n) => n.type === 'assigned' || n.type === 'comment' || n.type === 'due' || n.type === 'overdue')
      return [...direct].sort((a, b) => {
        if (a.type === 'assigned' && b.type !== 'assigned') return -1
        if (b.type === 'assigned' && a.type !== 'assigned') return 1
        return b.createdAt.localeCompare(a.createdAt)
      })
    }
    return list.filter((n) => n.type === 'status')
  }, [mine, unreadOnly, tab])

  const openNotification = (n: AppNotification, close: () => void) => {
    notificationService.markRead(n.id)
    close()
    if (n.itemId) navigate(`/browse/${n.itemId}`)
  }

  return (
    <Dropdown
      align="right"
      menuClassName="w-[420px] overflow-hidden rounded-lg border border-slate-200 p-0 shadow-xl"
      trigger={(open) => (
        <button
          className="relative rounded-full p-2 text-slate-600 hover:bg-slate-100"
          title="Notifications"
          onClick={() => {
            if (!open && meId) void notificationService.list(meId).catch(() => {})
          }}
        >
          <Bell size={18} />
          {badgeCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-none text-white">
              {badgeCount}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div className="flex max-h-[min(720px,80vh)] flex-col bg-white">
          <div className="flex items-start justify-between gap-3 px-4 pt-4">
            <h2 className="text-[22px] font-semibold leading-none text-[#172B4D]">Notifications</h2>
            <div className="flex items-center gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[#42526E]">
                Only show unread
                <button
                  type="button"
                  role="switch"
                  aria-checked={unreadOnly}
                  className={clsx('relative h-5 w-9 rounded-full transition-colors', unreadOnly ? 'bg-[#0C66E4]' : 'bg-slate-300')}
                  onClick={() => setUnreadOnly((v) => !v)}
                >
                  <span className={clsx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform', unreadOnly ? 'left-4' : 'left-0.5')} />
                </button>
              </label>
              <button
                type="button"
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                title="Open in new window"
                onClick={() => {
                  close()
                  navigate('/settings/notifications')
                }}
              >
                <ExternalLink size={16} />
              </button>
              <Dropdown
                align="right"
                menuClassName="w-48"
                trigger={(open) => (
                  <button type="button" className={clsx('rounded p-1.5 text-slate-500 hover:bg-slate-100', open && 'bg-slate-100')} title="More">
                    <MoreHorizontal size={16} />
                  </button>
                )}
              >
                {(closeMore) => (
                  <>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                      onClick={() => {
                        notificationService.markAllRead()
                        closeMore()
                      }}
                    >
                      Mark all as read
                    </button>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                      onClick={() => {
                        closeMore()
                        close()
                        navigate('/settings/notifications')
                      }}
                    >
                      Notification settings
                    </button>
                  </>
                )}
              </Dropdown>
            </div>
          </div>

          <div className="mt-3 flex gap-4 border-b border-slate-200 px-4">
            <button
              type="button"
              className={clsx(
                '-mb-px border-b-2 px-0.5 pb-2 text-[14px] font-medium',
                tab === 'direct' ? 'border-[#0C66E4] text-[#0C66E4]' : 'border-transparent text-slate-600 hover:text-slate-900',
              )}
              onClick={() => setTab('direct')}
            >
              Direct
            </button>
            <button
              type="button"
              className={clsx(
                '-mb-px border-b-2 px-0.5 pb-2 text-[14px] font-medium',
                tab === 'watching' ? 'border-[#0C66E4] text-[#0C66E4]' : 'border-transparent text-slate-600 hover:text-slate-900',
              )}
              onClick={() => setTab('watching')}
            >
              Watching
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-4 mt-3 flex gap-3 rounded-lg border border-slate-200 bg-[#F7F8F9] p-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#5558AF] text-[11px] font-bold text-white">T</div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-snug text-[#172B4D]">
                  Get instant TaskFlow updates in Microsoft Teams. Turn on notifications to track work, respond to and resolve tasks in real time within Microsoft Teams.
                </p>
                <button type="button" className="btn-default mt-2 text-xs">
                  Connect to Teams
                </button>
              </div>
            </div>

            <div className="px-4 pb-2 pt-4 text-[12px] font-bold uppercase tracking-wide text-slate-500">Latest</div>

            {shown.length === 0 && (
              <div className="px-4 py-8 text-center text-sm text-slate-500">
                {unreadOnly ? 'No unread notifications' : "You're all caught up"}
              </div>
            )}

            {shown.map((n) => {
              const item = n.itemId
                ? items.find((i) => i.id === n.itemId) ||
                  items.find((i) => {
                    const pk = pkOf('item', i.id)
                    return pk != null && String(pk) === String(n.itemId)
                  })
                : undefined
              const actorName = n.type === 'assigned' ? actorFromMessage(n.message) : undefined
              const actor = actorName ? users.find((u) => u.name === actorName) : undefined
              const when = timeAgo(n.createdAt).replace(/^about /i, '')

              return (
                <button
                  key={n.id}
                  type="button"
                  className="flex w-full gap-3 px-4 py-3 text-left hover:bg-[#F4F5F7]"
                  onClick={() => openNotification(n, close)}
                >
                  {n.type === 'assigned' ? (
                    <Avatar user={actor} size={36} />
                  ) : (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600">
                      <Layers size={16} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    {n.type === 'assigned' ? (
                      <>
                        <div className="text-[14px] leading-snug text-[#172B4D]">
                          <span className="font-semibold">{actorName}</span>
                          {` assigned ${assignedLabel(item)} to you`}
                          <span className="font-normal text-slate-500">{` · ${when}`}</span>
                        </div>
                        <div className="mt-2 rounded-md border border-slate-200 bg-white px-3 py-2">
                          <div className="flex items-start gap-2">
                            <TypeIcon type={item?.type ?? 'Task'} size={16} />
                            <div className="min-w-0">
                              <div className="truncate text-[14px] font-medium text-[#172B4D]">{item?.summary ?? n.message}</div>
                              <div className="mt-0.5 text-[12px] text-slate-500">
                                {(item?.id ?? n.itemId) || '—'} • {item?.status ?? 'To Do'}
                              </div>
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-[14px] leading-snug text-[#172B4D]">
                          {n.message}
                          <span className="text-slate-500">{` · ${when}`}</span>
                        </div>
                        {item && (
                          <div className="mt-1 text-[12px] text-slate-500">
                            {item.id} • {item.status}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  {!n.read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[#0C66E4]" />}
                </button>
              )
            })}

            <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
              <Flag size={28} className="text-[#0C66E4]" />
              <p className="text-[13px] text-slate-600">That&apos;s all your notifications from the last 30 days.</p>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-[12px] text-slate-500">
            <span>Press ↓ ↑ to move through notifications.</span>
            <button
              type="button"
              className="font-medium text-[#0C66E4] hover:underline"
              onClick={() => {
                close()
                navigate('/settings/notifications')
              }}
            >
              See all shortcuts
            </button>
          </div>
        </div>
      )}
    </Dropdown>
  )
}
