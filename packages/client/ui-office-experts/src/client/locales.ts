/** Expert library copy owned by this UI plugin. */
export const en = {
  title: 'Experts', subtitle: 'Save role instructions and capabilities for repeatable tasks.',
  create: 'Create expert', edit: 'Edit', copy: 'Copy', start: 'Start task', disable: 'Disable', enable: 'Enable', remove: 'Delete',
  cancel: 'Cancel', save: 'Save version', refresh: 'Refresh', back: 'Back to task', name: 'Name', instructions: 'Role instructions',
  workspace: 'Task workspace', noWorkspace: 'Add a workspace before starting a task.',
  files: 'Read and modify workspace files', shell: 'Run shell commands', skills: 'Skills', connectors: 'Connections',
  empty: 'Create an expert to reuse its instructions and selected capabilities.', noSkills: 'No installed skills in this workspace.',
  noConnectors: 'No configured connections.', disconnected: 'Not connected', disabled: 'Disabled', version: 'Version {version}',
  revisionHelp: 'Saving creates a new version. Existing tasks keep their selected version, even after this expert is disabled or deleted.',
  referenceHelp: 'Skill and connection choices reference existing installations. Their contents and availability can change independently. Shell access can invoke other local programs.',
  confirmDelete: 'Delete this expert? Its entry will disappear; existing tasks and saved versions remain available.',
  incomplete: 'Some skills could not be discovered. Refresh after restoring their files.',
  'error.failed': 'The operation could not be confirmed. Refresh to check the saved state before retrying.',
  'error.conflict': 'This expert changed elsewhere. Your draft is retained; reload the expert before saving.',
  'error.unavailable': 'This expert is unavailable for new tasks. Refresh the list.',
  'error.invalid': 'Enter a name and role instructions, and choose each capability only once.',
  'error.dependencies': 'Restore these required capabilities, then try again.',
  'dependency.skill': 'Skill', 'dependency.connector': 'Connection', 'dependency.catalog': 'Skill discovery', 'dependency.preset': 'Expert composition',
} as const

/** Typed dictionary keys for the expert page. */
export type ExpertLocaleKey = keyof typeof en

/** Simplified Chinese expert copy. */
export const zh: Record<ExpertLocaleKey, string> = {
  title: '专家', subtitle: '保存角色指令和能力配置，重复使用熟悉的工作方式',
  create: '创建专家', edit: '编辑', copy: '复制', start: '启动任务', disable: '停用', enable: '启用', remove: '删除',
  cancel: '取消', save: '保存版本', refresh: '刷新', back: '返回任务', name: '名称', instructions: '角色指令',
  workspace: '任务工作区', noWorkspace: '请先添加工作区，再启动任务',
  files: '读取和修改工作区文件', shell: '运行终端命令', skills: '技能', connectors: '连接器',
  empty: '创建专家，复用角色指令和选定的能力', noSkills: '此工作区没有已安装的技能',
  noConnectors: '没有已配置的连接器', disconnected: '未连接', disabled: '已停用', version: '版本 {version}',
  revisionHelp: '每次保存都会生成新版本。已有任务保留所选版本，编辑、停用或删除专家不改变已有任务',
  referenceHelp: '技能和连接器引用现有安装项，其内容和可用状态可独立变化。终端权限允许调用其他本地程序',
  confirmDelete: '删除此专家？专家入口将被隐藏，已有任务和保存的版本会保留',
  incomplete: '部分技能未能读取，请恢复文件后刷新',
  'error.failed': '无法确认操作结果，请刷新核对保存状态后再重试',
  'error.conflict': '此专家已在别处修改，草稿已保留，请重新加载专家后再保存',
  'error.unavailable': '此专家暂时不能启动新任务，请刷新列表',
  'error.invalid': '请填写名称和角色指令，每项能力只能选择一次',
  'error.dependencies': '请恢复以下所需能力后重试',
  'dependency.skill': '技能', 'dependency.connector': '连接器', 'dependency.catalog': '技能发现', 'dependency.preset': '专家配置',
}
