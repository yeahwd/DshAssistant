/** Connection management copy, owned by this plugin. */
export const en = {
  title: 'Connections', subtitle: 'Control account access and review uncertain writes.', back: 'Back to tasks', reload: 'Refresh status',
  empty: 'No connection providers are configured. Add a provider to the office profile to connect an account.',
  mcp: 'Manage MCP servers', mcpHelp: 'MCP servers remain in the plugin manager. Their existing connection settings are managed there.',
  connect: 'Authorize account', cancel: 'Cancel authorization', open: 'Continue in browser', enable: 'Enable', disable: 'Disable', refresh: 'Refresh authorization', revoke: 'Revoke access',
  confirm: 'Confirm revocation', keep: 'Keep connection', revokeHelp: 'Block this connection and revoke its saved grant at the provider?',
  account: 'Account', scopes: 'Granted scopes', tools: 'Available actions', read: 'Read', write: 'Write · approval required',
  pending: 'Write outcome needs review', check: 'Check external result', pendingHelp: 'Further writes are blocked until the provider confirms this result. Authorizing again does not resubmit the write.',
  revocationPending: 'Remote revocation is not confirmed. Access is blocked locally; retry revocation.',
  'status.ready': 'Connected', 'status.disabled': 'Disabled', 'status.revoked': 'Revoked', 'status.disconnected': 'Not connected', 'status.expired': 'Authorization required', 'status.unavailable': 'Provider unavailable',
  'phase.waiting': 'Waiting for authorization', 'phase.authorized': 'Authorization completed', 'phase.cancelled': 'Authorization cancelled', 'phase.failed': 'Authorization failed',
  'error.disabled': 'Enable the connection before trying again.', 'error.revoked': 'Access is revoked. Finish any pending revocation, enable and authorize again.',
  'error.expired': 'Authorization expired or could not be refreshed. Authorize the account again.', 'error.scope': 'This account lacks the required permission. Review the requested scopes before authorizing again.',
  'error.rate-limited': 'The provider is limiting requests. Wait before retrying.',
  'error.network': 'The provider could not be reached. Refresh status before retrying.', 'error.invalid': 'The provider configuration or request is invalid. Check its settings.',
  'error.cancelled': 'Authorization was cancelled.', 'error.unknown': 'The write result is unknown. Check the external result before submitting another write.',
  'error.unavailable': 'The provider is unavailable. Restore it before retrying.', 'error.approval': 'This write needs approval in its task.',
} as const
/** Keys accepted by connection management. */
export type ConnectorLocaleKey = keyof typeof en
/** Chinese connection management copy. */
export const zh: Record<ConnectorLocaleKey, string> = {
  title: '连接器', subtitle: '管理账号授权，核查结果未确认的写入', back: '返回任务', reload: '刷新状态',
  empty: '尚未配置连接器提供者。请在办公配置中添加提供者后授权账号',
  mcp: '管理 MCP 服务', mcpHelp: 'MCP 服务继续由插件管理器管理，请在那里查看和修改已有连接配置',
  connect: '授权账号', cancel: '取消授权', open: '在浏览器中继续', enable: '启用', disable: '禁用', refresh: '刷新授权', revoke: '撤销授权',
  confirm: '确认撤销', keep: '保留连接', revokeHelp: '阻止此连接器继续访问，并向平台撤销已保存的授权？',
  account: '账号', scopes: '已授予范围', tools: '可用操作', read: '读取', write: '写入 · 需要审批',
  pending: '写入结果待核查', check: '核查外部结果', pendingHelp: '在平台确认结果前暂停后续写入。重新授权不会再次提交该写入',
  revocationPending: '尚未确认平台撤销成功，本机已阻止访问，请重试撤销',
  'status.ready': '已连接', 'status.disabled': '已禁用', 'status.revoked': '已撤销', 'status.disconnected': '未连接', 'status.expired': '需要授权', 'status.unavailable': '提供者不可用',
  'phase.waiting': '等待授权', 'phase.authorized': '授权完成', 'phase.cancelled': '授权已取消', 'phase.failed': '授权失败',
  'error.disabled': '请先启用连接器再重试', 'error.revoked': '授权已撤销。请先完成待处理撤销，再启用并重新授权',
  'error.expired': '授权已过期或无法刷新，请重新授权账号', 'error.scope': '此账号缺少所需权限，请核对申请范围后重新授权',
  'error.rate-limited': '平台正在限流，请稍后再试。',
  'error.network': '暂时无法连接平台，请刷新状态后再决定是否重试', 'error.invalid': '提供者配置或请求无效，请检查配置',
  'error.cancelled': '授权已取消', 'error.unknown': '写入结果尚不确定，请先核查外部结果再提交新写入',
  'error.unavailable': '提供者不可用，请恢复后重试', 'error.approval': '此写入需要在任务中审批',
}
