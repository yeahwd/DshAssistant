/** Memory page strings and accessible labels. */
export const en = {
  title: 'Memory', subtitle: 'Save facts you want future tasks to use.', back: 'Back to task', scope: 'Memory scope', personal: 'Personal · all workspaces',
  scopeHelp: 'Workspace facts apply only to tasks in that workspace. For the same topic, an enabled workspace fact takes priority over a personal fact.',
  historyHelp: 'Correction, deletion and disabling affect later recall. Earlier messages and memory snapshots remain in task history and may still appear in continuing tasks. Start a new task to leave that history behind.',
  safetyHelp: 'Save preferences and facts only. Do not enter passwords, keys or tokens. Extraction is off by default. Opting in creates candidates; review and confirm them before use.',
  extraction: 'Allow memory candidates (trial)', pending: 'Awaiting review · not used', confirm: 'Confirm and use',
  create: 'Add memory', edit: 'Correct', save: 'Save memory', cancel: 'Cancel', refresh: 'Refresh', topic: 'Topic', text: 'Fact',
  topicHelp: 'Use one topic for each fact. Correct the existing entry to replace it.', enabled: 'Use this memory', disabled: 'Disabled',
  scopeOn: 'Recall enabled for this scope', scopeOff: 'Recall disabled for this scope', disableScope: 'Disable this scope', enableScope: 'Enable this scope',
  disable: 'Disable', enable: 'Enable', remove: 'Delete', confirmDelete: 'Delete this memory? Future recall will exclude it. Historical task messages remain.',
  empty: 'No saved memories in this scope.', loading: 'Loading memories…', saved: 'Memory changes saved.', revision: 'Revision {revision}',
  'error.failed': 'The result could not be confirmed. Keep a copy of your draft, close the editor and refresh before retrying.',
  'error.conflict': 'Memory changed elsewhere. Your draft is retained. Keep a copy, cancel editing and refresh before saving again.',
  'error.invalid': 'Use a unique, non-empty topic and a short fact. The scope may be full or unavailable.',
  'error.sensitive': 'This looks like sensitive information and was not saved. Remove credentials before trying again.',
  'error.forbidden': 'Only the local owner can manage these memories.',
} as const

/** Typed memory dictionary keys. */
export type MemoryLocaleKey = keyof typeof en

/** Simplified Chinese memory page strings. */
export const zh: Record<MemoryLocaleKey, string> = {
  title: '记忆', subtitle: '保存希望后续任务使用的事实与偏好', back: '返回任务', scope: '记忆范围', personal: '个人 · 所有工作区',
  scopeHelp: '项目记忆只用于该工作区的任务。同一主题下，已启用的项目记忆优先于个人记忆。',
  historyHelp: '纠正、删除和停用会影响后续检索。历史消息和记忆快照仍会保留，继续旧任务时可能仍在上下文中。需要排除这些历史内容时，请新建任务。',
  safetyHelp: '只保存事实和偏好，请勿填写密码、密钥或令牌。自动提取默认关闭。启用后只生成候选，请审核并确认后使用。',
  extraction: '允许提取记忆候选（试用）', pending: '待确认 · 尚未使用', confirm: '确认并使用',
  create: '添加记忆', edit: '纠正', save: '保存记忆', cancel: '取消', refresh: '刷新', topic: '主题', text: '事实',
  topicHelp: '每个事实使用一个主题。需要替换时，请纠正已有记忆。', enabled: '使用这条记忆', disabled: '已停用',
  scopeOn: '此范围已启用记忆检索', scopeOff: '此范围已停用记忆检索', disableScope: '停用此范围', enableScope: '启用此范围',
  disable: '停用', enable: '启用', remove: '删除', confirmDelete: '删除此记忆？后续检索将排除它，历史任务消息仍会保留。',
  empty: '此范围尚无保存的记忆', loading: '正在读取记忆…', saved: '记忆修改已保存', revision: '修订 {revision}',
  'error.failed': '无法确认操作结果。请保留草稿副本，关闭编辑并刷新核对后再重试。',
  'error.conflict': '记忆已在别处修改，草稿已保留。请复制草稿，取消编辑并刷新后再保存。',
  'error.invalid': '请使用唯一且非空的主题和简短事实；也可能是该范围已满或工作区不可用。',
  'error.sensitive': '内容疑似包含敏感信息，未保存。请移除凭据后重试。',
  'error.forbidden': '只有本机所有者可以管理这些记忆。',
}
