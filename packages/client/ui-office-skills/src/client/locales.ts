/** Skill library copy, owned by this plugin. */
export const en = {
  scan: 'Inspect before importing', scanTitle: 'Static review', history: 'Version history', closeHistory: 'Close history',
  scanLimit: 'This review flags a limited set of text patterns and executable files. No findings does not establish safety. Review the source; tool permissions still apply.',
  noFindings: 'No supported indicators found.', noMissing: 'Declared prerequisites are present on this Host.',
  'finding.executable': 'Executable resource', 'finding.policy': 'Instruction or permission override', 'finding.secrets': 'Credential-related text', 'finding.network': 'Network address', 'finding.destructive': 'Destructive command text',
  title: 'Skills', subtitle: 'Browse instructions and choose skills for each expert.', back: 'Back to tasks',
  experts: 'Choose for an expert', plugins: 'Manage executable plugins', distinction: 'Skills are instructions and supporting files. Importing a skill does not install programs or grant tool permissions. Executable plugins use the separate plugin manager.',
  workspace: 'Workspace', userCatalog: 'User skills', search: 'Search skills', path: 'Local bundle path', pathHelp: 'Enter an absolute folder or SKILL.md path on the computer running DSH. Imported copies remain after the source changes.',
  import: 'Import skill', update: 'Update from path', refresh: 'Refresh', available: 'Available', blocked: 'Unavailable', disabled: 'Disabled', external: 'Existing source · read-only', version: 'Installed version {version}',
  enable: 'Enable', disable: 'Disable', remove: 'Remove', details: 'View instructions', close: 'Close instructions', empty: 'No matching skills.', loading: 'Loading skills…',
  removeHelp: 'Remove this skill from future selection? Saved resources and task history remain.', cancel: 'Cancel', confirmRemove: 'Confirm removal',
  updateHelp: 'Use the path above for a replacement with the same skill name. A rejected update keeps the installed version.',
  incomplete: 'Some skill sources could not be read. Refresh after restoring them.',
  'problem.command': 'Missing program', 'problem.bundle': 'Plugin unavailable', 'problem.files': 'Saved files unavailable', 'problem.shadowed': 'Another source owns this name',
  'error.failed': 'The operation could not be confirmed. Refresh to check the installed version before retrying.',
  'error.invalid': 'The bundle is invalid or exceeds import limits. Check SKILL.md, dependency metadata and file links, then retry.',
  'error.conflict': 'This skill changed in another window. Refresh before retrying.', 'error.unavailable': 'This skill is unavailable. Refresh the library.',
  'error.duplicate': 'That skill name is already installed. Update its existing entry or choose a different name.',
} as const
/** Dictionary keys shared by both languages. */
export type SkillLocaleKey = keyof typeof en
/** Chinese skill library copy. */
export const zh: Record<SkillLocaleKey, string> = {
  scan: '导入前检查', scanTitle: '静态检查', history: '版本历史', closeHistory: '关闭历史',
  scanLimit: '此检查只提示有限的文字模式和可执行文件。没有发现不代表安全，请审阅源文件；工具权限仍然生效。',
  noFindings: '未发现支持检测的提示项。', noMissing: '声明的依赖在此 Host 上已就绪。',
  'finding.executable': '可执行资源', 'finding.policy': '覆盖指令或权限', 'finding.secrets': '涉及凭据的文字', 'finding.network': '网络地址', 'finding.destructive': '破坏性命令文字',
  title: '技能', subtitle: '浏览技能指令，并为每位专家选择技能。', back: '返回任务',
  experts: '为专家选择技能', plugins: '管理可执行插件', distinction: '技能包含指令和配套文件。导入技能不会安装程序或授予工具权限。可执行插件使用独立的插件管理器。',
  workspace: '工作区', userCatalog: '用户技能', search: '搜索技能', path: '本地技能包路径', pathHelp: '填写运行 DSH 的电脑上的绝对目录或 SKILL.md 路径。导入后保存独立副本，源文件修改不会影响该版本。',
  import: '导入技能', update: '从路径更新', refresh: '刷新', available: '可用', blocked: '不可用', disabled: '已禁用', external: '已有来源 · 只读', version: '已安装版本 {version}',
  enable: '启用', disable: '禁用', remove: '移除', details: '查看指令', close: '关闭指令', empty: '没有匹配的技能。', loading: '正在加载技能…',
  removeHelp: '将此技能从后续选择中移除？已保存的资源和任务历史会保留。', cancel: '取消', confirmRemove: '确认移除',
  updateHelp: '使用上方路径更新同名技能。更新被拒绝时保留原安装版本。', incomplete: '部分技能来源无法读取，恢复后请刷新。',
  'problem.command': '缺少程序', 'problem.bundle': '插件不可用', 'problem.files': '已保存文件不可用', 'problem.shadowed': '其他来源占用了此名称',
  'error.failed': '操作结果未能确认。请先刷新核对已安装版本，再决定是否重试。',
  'error.invalid': '技能包无效或超过导入限制。请检查 SKILL.md、依赖声明及文件链接后重试。',
  'error.conflict': '此技能已在其他窗口修改，请刷新后重试。', 'error.unavailable': '此技能已不可用，请刷新列表。',
  'error.duplicate': '此技能名称已安装，请更新已有条目或使用其他名称。',
}
