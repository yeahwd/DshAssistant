/** Localized controls for the organization tree and member table. */
export const directoryZh = {
  department: '部门', add: '添加', search: '搜索人员/部门名称', collapse: '收起部门树', expand: '展开部门树',
  total: '总人数', direct: '仅查看直属部门成员', descendants: '查看全部下级部门成员', batch: '批量操作',
  import: '批量导入与更新', exportAll: '导出当前列表', exportSelected: '导出所选成员', selected: '已选择',
  selectAll: '选择本页全部成员', selectMember: '选择成员', columns: '列设置', status: '账号状态',
  edit: '编辑', more: '更多', details: '查看详情与权限', assignment: '调整部门', enabled: '已启用',
  disabled: '已停用', closed: '已注销', role: '角色', all: '全部状态', filter: '应用筛选', reset: '重置',
  previous: '上一页', next: '下一页', perPage: '每页条数', page: '页', empty: '没有符合条件的成员',
  noDepartment: '没有匹配的部门', noSelection: '请先选择成员', console: '企业控制台',
} as const

/** English controls corresponding to the organization directory. */
export const directoryEn: Record<keyof typeof directoryZh, string> = {
  department: 'Departments', add: 'Add', search: 'Search people or departments', collapse: 'Collapse departments', expand: 'Expand departments',
  total: 'Members', direct: 'Direct department members', descendants: 'Include child departments', batch: 'Bulk actions',
  import: 'Import or update members', exportAll: 'Export current list', exportSelected: 'Export selected members', selected: 'Selected',
  selectAll: 'Select all members on this page', selectMember: 'Select member', columns: 'Columns', status: 'Account status',
  edit: 'Edit', more: 'More', details: 'Details and permissions', assignment: 'Change department', enabled: 'Enabled',
  disabled: 'Disabled', closed: 'Closed', role: 'Role', all: 'All statuses', filter: 'Apply filter', reset: 'Reset',
  previous: 'Previous page', next: 'Next page', perPage: 'Rows per page', page: 'Page', empty: 'No matching members',
  noDepartment: 'No matching departments', noSelection: 'Select members first', console: 'Enterprise console',
}
