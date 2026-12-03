import { useSyncExternalStore } from 'react'
import type { IssueType } from '../types'

const storageKey = (projectRef: string) => `taskflow.workTypeLayout.${projectRef}`

type FieldRef = { id: string }
type LayoutSections = {
  descriptionFields?: FieldRef[]
  contextFields?: FieldRef[]
  otherFields?: FieldRef[]
  systemFields?: FieldRef[]
}
export type LayoutMap = Partial<Record<IssueType, LayoutSections>>

const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

export function subscribeWorkTypeLayout(onStoreChange: () => void) {
  listeners.add(onStoreChange)
  const onStorage = (e: StorageEvent) => {
    if (e.key && e.key.startsWith('taskflow.workTypeLayout.')) onStoreChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onStoreChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function loadWorkTypeLayouts(projectRef: string): LayoutMap | null {
  try {
    const raw = localStorage.getItem(storageKey(projectRef))
    if (!raw) return null
    return JSON.parse(raw) as LayoutMap
  } catch {
    return null
  }
}

export function saveWorkTypeLayouts(projectRef: string, configs: LayoutMap) {
  localStorage.setItem(storageKey(projectRef), JSON.stringify(configs))
  emit()
}

/** Persist under both project id and key so task views can resolve either. */
export function saveWorkTypeLayoutsForProject(
  project: { id: string; key: string },
  configs: LayoutMap,
) {
  saveWorkTypeLayouts(project.id, configs)
  if (project.key && project.key !== project.id) {
    saveWorkTypeLayouts(project.key, configs)
  }
}

function layoutForProject(projectId?: string, projectKey?: string): LayoutMap | null {
  if (projectId) {
    const byId = loadWorkTypeLayouts(projectId)
    if (byId) return byId
  }
  if (projectKey && projectKey !== projectId) {
    const byKey = loadWorkTypeLayouts(projectKey)
    if (byKey) return byKey
  }
  return null
}

/**
 * Description + context fields are shown on the work item.
 * If this work type has a saved layout, only those sections are visible.
 */
export function isWorkTypeFieldVisible(
  projectId: string | undefined,
  type: IssueType,
  fieldId: string,
  projectKey?: string,
): boolean {
  const layouts = layoutForProject(projectId, projectKey)
  const cfg = layouts?.[type]
  if (!cfg) return true
  const visible = [...(cfg.descriptionFields ?? []), ...(cfg.contextFields ?? [])]
  return visible.some((f) => f.id === fieldId)
}

export function useWorkTypeFieldVisible(
  projectId: string | undefined,
  type: IssueType | undefined,
  fieldId: string,
  projectKey?: string,
): boolean {
  return useSyncExternalStore(
    subscribeWorkTypeLayout,
    () => (type ? isWorkTypeFieldVisible(projectId, type, fieldId, projectKey) : true),
    () => true,
  )
}
