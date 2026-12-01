/** Fields shared by manual creation and editing inside the existing Rules view. */
import type { ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ScheduleCatalogEntry, SchedulePatch, ScheduleTargetRequest, ScheduleRequirement, ScheduleRequirementChoice } from '@deepseek-ai/dsh-schedule/client'
import { Cron, RRule } from '@deepseek-ai/dsh-util-time'
import clsx from 'clsx'
import { DEFAULT_WORKSPACE_DIRECTORY, workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import { Button, IconClockOutlineRegular, Input, PathLabel } from '@deepseek-ai/dsh-client-ui-primitives'
import { ClockPicker } from './ClockPicker.tsx'
import { DatePicker } from './DatePicker.tsx'
import { defaultTiming, rruleFromDraft, timingFromDraft, timingFromRecord } from './editor-timing.ts'
import type { FrequencyPreset, TimingDraft } from './editor-timing.ts'
import { RuleSelectRow, RuleZoneRow } from './RuleSelectRow.tsx'
import { formatScheduleFrequency, zoneLabel } from './schedule-format.ts'
import type { FrequencyZone } from './schedule-format.ts'
import { RuleStepper, RuleWeekdayRow } from './TaskRuleControls.tsx'
import { IconCalendarOutlineRegular } from './CalendarIcon.tsx'
import type { TaskManagerKey } from './task-manager-locales.ts'
import css from './TaskManagerPage.module.css'

/** Local form values; only Save writes a task. */
export interface TaskEditorDraft extends TimingDraft {
  readonly title: string
  readonly prompt: string
  readonly target: 'session' | 'new_once' | 'new'
  readonly sessionId: string
  readonly cwd: string
  readonly agentPreset: string
  readonly requirements: readonly ScheduleRequirement[]
}

/** Registered Workspaces offered as the directory of a created Session. */
interface ProjectChoices {
  readonly items: readonly { readonly value: string; readonly label: string }[]
  /** Directory a new destination starts with: the default Workspace, else the first listed one, else empty. */
  readonly defaultCwd: string
}

/** Label Workspaces as the Workspace list does and select the directory a new destination starts with. */
export function projectChoices(workspaces: WorkspaceSnapshot['items'], defaultName: string): ProjectChoices {
  return {
    items: workspaces.map(workspace => ({ value: workspace.path, label: workspaceDisplayTitle(workspace.title, defaultName) })),
    defaultCwd: (workspaces.find(workspace => workspace.title === DEFAULT_WORKSPACE_DIRECTORY) ?? workspaces[0])?.path ?? '',
  }
}

/** Initialize a new task without creating or activating a Session. */
export function newTaskDraft(): TaskEditorDraft {
  return { ...defaultTiming(), title: '', prompt: '', target: 'new_once', sessionId: '', cwd: '', agentPreset: '', requirements: [] }
}

/** Seed an edit without normalizing unsupported stored rules. */
export function taskDraft(task: ScheduleCatalogEntry): TaskEditorDraft {
  return {
    ...timingFromRecord(task), title: task.title, prompt: task.prompt,
    target: task.target.kind, sessionId: task.target.kind === 'session' ? task.target.sessionId : '',
    cwd: task.target.kind === 'session' ? '' : task.target.create.cwd ?? '',
    agentPreset: task.target.kind === 'session' ? '' : task.target.create.agentPreset ?? '',
    requirements: task.requirements ?? [],
  }
}

/**
 * Validate the form while retaining untouched stored timing.
 * @param draft - Current form values.
 * @param changes - Existing task patch; omitted validates a new timing as well.
 * @returns First correction key, `incomplete` for missing required fields, or undefined when valid.
 */
export function taskDraftIssue(draft: TaskEditorDraft, changes?: SchedulePatch): TaskManagerKey | 'incomplete' | undefined {
  if (draft.title.trim() === '' || draft.prompt.trim() === '' || draft.target === 'session' && draft.sessionId === '') return 'incomplete'
  if (draft.title.trim().length > 120) return 'rule.invalidTitle'
  if (draft.frequency !== 'once' && draft.frequency !== 'advanced'
    && (!/^[1-9]\d*$/.test(draft.interval) || !Number.isSafeInteger(Number(draft.interval)))) return 'rule.invalidInterval'
  if (draft.frequency === 'weekly' && draft.weekdays.length === 0) return 'rule.requiredWeekday'
  if (draft.frequency === 'monthly' && (!Number.isInteger(draft.monthDay) || draft.monthDay < 1 || draft.monthDay > 31)) return 'rule.invalidMonthDay'
  if (draft.frequency === 'daily' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.dailyTime)) return 'rule.invalidTime'
  // An untouched stored rule remains authoritative for a content-only edit.
  if (changes !== undefined && changes.timing === undefined) return undefined
  const timing = timingFromDraft(draft, true)
  const parsed = timing.kind === 'cron' ? Cron.parse(timing.cron.expression, timing.cron.time_zone)
    : timing.kind === 'rrule' ? RRule.parse(timing.rrule, { rejectIneffectiveSetPositions: true }) : undefined
  if (parsed?.kind !== 'rejected') return undefined
  if (parsed.reason === 'time_zone') return 'rule.invalidZone'
  if (parsed.reason === 'density') return 'rule.tooComplex'
  return draft.frequency === 'advanced' ? 'rule.invalid' : 'rule.invalidTime'
}

/** Only meaningful field changes enter the CAS edit; untouched timing is never rewritten. */
export function taskDraftPatch(draft: TaskEditorDraft, original: ScheduleCatalogEntry, intervalFromNow = false): SchedulePatch {
  const seeded = taskDraft(original)
  const timingChanged = JSON.stringify(timingFromDraft(draft)) !== JSON.stringify(timingFromDraft(seeded))
  const targetChanged = draft.target !== seeded.target || draft.sessionId !== seeded.sessionId
    || draft.cwd !== seeded.cwd || draft.agentPreset !== seeded.agentPreset
  return {
    ...(JSON.stringify(draft.requirements) === JSON.stringify(seeded.requirements) ? {} : { requirements: draft.requirements }),
    ...(draft.title.trim() === seeded.title.trim() ? {} : { title: draft.title.trim() }),
    ...(draft.prompt.trim() === seeded.prompt.trim() ? {} : { prompt: draft.prompt.trim() }),
    ...(timingChanged ? { timing: timingFromDraft(draft, intervalFromNow) } : {}),
    ...(targetChanged ? { target: draftTarget(draft) } : {}),
  }
}

/** Reapply changed field groups only after the user chooses to review a newer revision. */
export function reapplyTaskDraft(draft: TaskEditorDraft, latest: ScheduleCatalogEntry, changes: SchedulePatch): TaskEditorDraft {
  const { title, prompt, target, sessionId, cwd, agentPreset, requirements, ...timing } = draft
  const { title: latestTitle, prompt: latestPrompt, target: latestTarget,
    sessionId: latestSessionId, cwd: latestCwd, agentPreset: latestPreset, requirements: latestRequirements, ...latestTiming
  } = taskDraft(latest)
  return {
    ...(changes.timing === undefined ? latestTiming : timing),
    requirements: changes.requirements === undefined ? latestRequirements : requirements,
    title: changes.title === undefined ? latestTitle : title,
    prompt: changes.prompt === undefined ? latestPrompt : prompt,
    ...(changes.target === undefined
      ? { target: latestTarget, sessionId: latestSessionId, cwd: latestCwd, agentPreset: latestPreset }
      : { target, sessionId, cwd, agentPreset }),
  }
}

/** Resolve the selected destination, workspace and expert. */
export function draftTarget(draft: TaskEditorDraft): ScheduleTargetRequest {
  if (draft.target === 'session') return { kind: 'session', sessionId: draft.sessionId as SessionId }
  const create = {
    ...(draft.cwd === '' ? {} : { cwd: draft.cwd }),
    ...(draft.agentPreset === '' ? {} : { agentPreset: draft.agentPreset }),
  }
  return { kind: draft.target, create }
}

/** Render manual creation and inline edits with the existing task rule controls. */
export function TaskEditorFields({ draft, onChange, projects, disabled, original, loadPresets, loadRequirements, t }: {
  readonly draft: TaskEditorDraft
  readonly onChange: (draft: TaskEditorDraft) => void
  readonly projects: ProjectChoices
  readonly disabled: boolean
  readonly original?: ScheduleCatalogEntry | undefined
  readonly loadRequirements: () => Promise<readonly ScheduleRequirementChoice[] | undefined>
  readonly loadPresets: () => Promise<readonly { id: string; name?: string }[] | undefined>
  readonly t: PropsLocale<'schedule.manager'>['t']
}): ReactNode {
  const [resources, setResources] = useState<readonly ScheduleRequirementChoice[] | 'error'>([])
  const [presets, setPresets] = useState<readonly { id: string; name?: string }[] | 'loading' | 'error'>('loading')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    void loadRequirements().then((value) => { if (active) setResources(value ?? 'error') })
    void loadPresets().then((value) => { if (active) setPresets(value ?? 'error') })
    return () => { active = false }
  }, [loadPresets, loadRequirements, reload])
  const [dateOpen, setDateOpen] = useState(false)
  const [clockOpen, setClockOpen] = useState(false)
  const dateAnchor = useRef<HTMLButtonElement>(null)
  const clockAnchor = useRef<HTMLButtonElement>(null)
  const id = useId()
  const dateAnchorName = `--dsh-schedule-date-${id.replaceAll(':', '')}`
  const clockAnchorName = `--dsh-schedule-clock-${id.replaceAll(':', '')}`
  const rowId = (name: string): string => `${id}-${name}`
  const change = (patch: Partial<TaskEditorDraft>): void => { onChange({ ...draft, ...patch }) }
  const clock = draft.frequency === 'daily' ? `${draft.dailyTime}:00` : draft.start.slice(11)
  const frequencyZone: FrequencyZone = { system: Intl.DateTimeFormat().resolvedOptions().timeZone, label: zone => zoneLabel(zone, t) }
  const targetLabel = (target: TaskEditorDraft['target']): string =>
    t(target === 'session' ? 'host.currentConversation' : target === 'new_once' ? 'host.targetNewOnce' : 'host.targetNew')
  const currentSessionId = original?.target.kind === 'session' ? original.target.sessionId : ''
  const weekdays = draft.frequency === 'weekly' && draft.weekdays.length === 5 && [1, 2, 3, 4, 5].every(day => draft.weekdays.includes(day))
  const frequencyItems = [
    { id: 'weekly', label: t('rule.weekly') }, { id: 'weekdays', label: t('rule.weekdays') },
    { id: 'daily', label: t('rule.daily') }, { id: 'hourly', label: t('rule.everyHours') },
    { id: 'minutely', label: t('rule.everyMinutes') }, { id: 'monthly', label: t('host.frequency.monthly') },
    { id: 'once', label: t('rule.once') }, { id: 'advanced', label: t('host.frequency.advanced') },
  ]
  const frequencyValue = weekdays ? 'weekdays' : draft.frequency
  // The directory line tells which folder a Workspace title such as Default workspace stands for.
  const workspaceItems = projects.items.map(choice => ({
    id: choice.value, label: <span className={css.workspaceMenuItem}><span>{choice.label}</span>
      <PathLabel path={choice.value} className={css.workspaceMenuPath} /></span>,
  }))
  return <fieldset disabled={disabled} className={css.taskEditor} onKeyDownCapture={(event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !dateOpen && !clockOpen) return
    event.preventDefault(); event.stopPropagation()
    if (dateOpen) { setDateOpen(false); dateAnchor.current?.focus() }
    else { setClockOpen(false); clockAnchor.current?.focus() }
  }}>
    {original === undefined && <RuleSelectRow label={t('automation.template')} value="" current={t('automation.chooseTemplate')}
      disabled={disabled} items={(['daily', 'weekly'] as const).map(id => ({ id, label: t(`automation.${id}Title`) }))}
      onChange={(value) => {
        const kind = value === 'daily' ? 'daily' : 'weekly'
        change({ title: t(`automation.${kind}Title`), prompt: t(`automation.${kind}Prompt`), frequency: kind,
          interval: '1', dailyTime: '09:00', weekdays: [1], start: `${draft.start.slice(0, 10)}T09:00:00` })
      }} />}
    <label className={css.editorField}>{t('detail.name')}<Input value={draft.title} maxLength={120} aria-required placeholder={t('detail.namePlaceholder')}
      onChange={(event) => { change({ title: event.target.value }) }} /></label>
    <label className={css.editorField}>{t('detail.instruction')}<textarea className={css.instruction} aria-required placeholder={t('detail.instructionPlaceholder')}
      value={draft.prompt} onChange={(event) => { change({ prompt: event.target.value }) }} /></label>
    <div className={css.ruleRows}>
      <RuleSelectRow label={t('host.target')} value={draft.target} current={targetLabel(draft.target)} disabled={disabled}
        listClassName={css.targetMenu} items={[
          ...(currentSessionId === '' ? [] : [{ id: 'session', label: targetLabel('session') }]),
          ...(['new_once', 'new'] as const).map(value => ({
            id: value, label: <span className={css.targetMenuItem}><span>{targetLabel(value)}</span>
              <span className={css.targetMenuDescription}>{t(value === 'new_once' ? 'host.targetNewOnceHelp' : 'host.targetNewHelp')}</span></span>,
          })),
        ]}
        onChange={(value) => { change({ target: value as TaskEditorDraft['target'],
          sessionId: value === 'session' ? currentSessionId : draft.sessionId,
          cwd: value === 'session' ? '' : draft.target === 'session' ? projects.defaultCwd : draft.cwd }) }} />
      {draft.target !== 'session' && <RuleSelectRow label={t('host.project')} value={draft.cwd} disabled={disabled}
        current={projects.items.find(choice => choice.value === draft.cwd)?.label ?? (draft.cwd || t('host.ungrouped'))}
        listClassName={css.workspaceMenu} items={workspaceItems.length === 0 ? [{ id: '', label: t('host.ungrouped'), disabled: true }]
          : workspaceItems} onChange={(cwd) => { change({ cwd }) }} />}
      {draft.target !== 'session' && <RuleSelectRow label={t('automation.expert')} value={draft.agentPreset} disabled={disabled || presets === 'loading'}
        current={typeof presets !== 'string' ? presets.find(item => item.id === draft.agentPreset)?.name ?? (draft.agentPreset || t('automation.defaultExpert')) : draft.agentPreset || t('automation.defaultExpert')}
        items={[{ id: '', label: t('automation.defaultExpert') }, ...(typeof presets === 'string' ? [] : presets.map(item => ({ id: item.id, label: item.name ?? item.id })))]}
        onChange={(agentPreset) => { change({ agentPreset }) }} />}
      {draft.target !== 'session' && presets === 'error' && <p className={css.saveFailure} role="alert">{t('automation.expertsError')}
        <Button size="sm" onClick={() => { setPresets('loading'); setReload(value => value + 1) }}>{t('list.retry')}</Button></p>}
    </div>
    <section className={css.editorField} aria-label={t('automation.connections')}>
      <h3>{t('automation.connections')}</h3>
      {resources === 'error' ? <p role="alert">{t('automation.connectionsError')}</p>
        : resources.length === 0 && draft.requirements.length === 0 ? <p>{t('automation.noConnections')}</p> : null}
      {[...(resources === 'error' ? [] : resources), ...draft.requirements.filter(required => resources === 'error'
        || !resources.some(choice => choice.provider === required.provider && choice.reference === required.reference))
        .map(required => ({ ...required, label: t('automation.unavailableConnection') }))].map((choice) => {
        const selected = draft.requirements.some(required =>
          required.provider === choice.provider && required.reference === choice.reference)
        return <label key={JSON.stringify([choice.provider, choice.reference])} className={css.resourceChoice}>
          <input type="checkbox" disabled={disabled} checked={selected} onChange={() => { change({ requirements: selected
            ? draft.requirements.filter(required => required.provider !== choice.provider || required.reference !== choice.reference)
            : [...draft.requirements, { provider: choice.provider, reference: choice.reference }] }) }} />{choice.label}
        </label>
      })}
    </section>
    <section className={css.editorField} aria-label={t('rule.title')}><h3>{t('rule.title')}</h3><div className={css.ruleRows}>
      <RuleSelectRow label={t('rule.repeat')} value={frequencyValue} disabled={disabled} items={frequencyItems}
        current={(frequencyItems.find(item => item.id === frequencyValue) as { label: string }).label} onChange={(value) => {
          const frequency = value === 'weekdays' ? 'weekly' : value as FrequencyPreset
          change({ frequency, ...(value === 'weekdays' ? { weekdays: [1, 2, 3, 4, 5] } : {}),
            ...(frequency === 'advanced' ? { rrule: rruleFromDraft(draft, original === undefined) } : {}) })
        }} />
      {draft.frequency !== 'once' && draft.frequency !== 'advanced' && <div className={css.ruleRow}>
        <label className={css.ruleLabel} htmlFor={rowId('interval')}>{t('host.interval')}</label>
        <RuleStepper id={rowId('interval')} min={1} max={Number.MAX_SAFE_INTEGER} value={Number(draft.interval)} disabled={disabled}
          increaseLabel={t('timing.intervalIncrease')} decreaseLabel={t('timing.intervalDecrease')}
          onChange={(value) => { change({ interval: String(value) }) }} />
      </div>}
      {draft.frequency === 'weekly' && <RuleWeekdayRow weekdays={draft.weekdays} disabled={disabled} t={t} rowId={rowId}
        onToggle={(day) => { change({ weekdays: draft.weekdays.includes(day)
          ? draft.weekdays.filter(value => value !== day) : [...draft.weekdays, day].sort() }) }} />}
      {draft.frequency === 'monthly' && <div className={css.ruleRow}>
        <label className={css.ruleLabel} htmlFor={rowId('monthDay')}>{t('host.monthDay')}</label>
        <RuleStepper id={rowId('monthDay')} min={1} max={31} value={draft.monthDay} disabled={disabled}
          increaseLabel={t('timing.intervalIncrease')} decreaseLabel={t('timing.intervalDecrease')}
          onChange={(value) => { change({ monthDay: value }) }} />
      </div>}
      {draft.frequency === 'once' && <div className={css.ruleRow}>
        <label className={css.ruleLabel} htmlFor={rowId('date')}>{t('timing.date')}</label>
        <button ref={dateAnchor} style={{ anchorName: dateAnchorName }} id={rowId('date')} type="button" disabled={disabled}
          className={clsx(css.ruleInput, css.ruleControl, css.pickerTrigger)} aria-label={t('timing.date')}
          aria-haspopup="dialog" aria-expanded={dateOpen} onClick={() => { setDateOpen(true) }}>
          <span>{draft.start.slice(0, 10).replaceAll('-', '/')}</span><IconCalendarOutlineRegular className={css.pickerIcon} />
        </button>
        <DatePicker open={dateOpen && !disabled} anchorRef={dateAnchor} anchorName={dateAnchorName} value={draft.start.slice(0, 10)}
          onPick={(date) => { change({ start: `${date}T${clock}` }); setDateOpen(false) }}
          onClose={() => { setDateOpen(false) }} t={t} />
      </div>}
      {draft.frequency !== 'advanced' && draft.frequency !== 'minutely' && draft.frequency !== 'hourly' && <div className={css.ruleRow}>
        <label className={css.ruleLabel} htmlFor={rowId('time')}>{t('timing.time')}</label>
        <button ref={clockAnchor} style={{ anchorName: clockAnchorName }} id={rowId('time')} type="button" disabled={disabled}
          className={clsx(css.ruleInput, css.ruleControl, css.pickerTrigger)} aria-label={t('timing.time')}
          aria-haspopup="dialog" aria-expanded={clockOpen} onClick={() => { setClockOpen(true) }}>
          <span>{clock}</span><IconClockOutlineRegular className={css.pickerIcon} />
        </button>
        <ClockPicker open={clockOpen && !disabled} anchorRef={clockAnchor} anchorName={clockAnchorName} value={clock} seconds={draft.frequency !== 'daily'}
          onPick={(time) => { change(draft.frequency === 'daily' ? { dailyTime: time.slice(0, 5) }
            : { start: `${draft.start.slice(0, 10)}T${time}` }) }} onClose={() => { setClockOpen(false) }} t={t} />
      </div>}
      {(draft.frequency !== 'advanced' || draft.rrule.trim() !== '' && !draft.rrule.trimStart().startsWith('DTSTART')) && <RuleZoneRow value={draft.timeZone} disabled={disabled} t={t}
        onChange={(timeZone) => { change({ timeZone }) }} />}
    </div></section>
    {draft.frequency === 'advanced' && <div className={css.editorField}>
      {original !== undefined && original.kind !== 'rrule' && original.kind !== 'cron' && draft.rrule === ''
        && <p>{formatScheduleFrequency(original, t, frequencyZone)}</p>}
      <label className={css.editorField}>{t('host.customRule')}<textarea className={css.instruction}
        value={draft.rrule} onChange={(event) => { change({ rrule: event.target.value }) }} /></label>
    </div>}

  </fieldset>
}
