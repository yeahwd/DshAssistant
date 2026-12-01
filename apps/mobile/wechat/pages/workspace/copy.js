const zh = {
  title: '移动工作区', user: '工作区账号', key: '账号访问密钥', signIn: '验证微信并登录', signOut: '退出登录',
  setup: '请管理员设置小程序的工作区 HTTPS 域名。', needsLogin: '使用管理员已绑定的微信和工作区账号登录。',
  expired: '访问权限已失效，请重新登录。', refused: '此账号未获准执行该操作。', offline: '连接中断，恢复连接后重新核对权限。',
  failed: '服务暂不可用，请刷新后核对结果。', ready: '已连接', refresh: '刷新', tasks: '任务和远程操作', files: '团队文件',
  libraryUnavailable: '团队资料库尚未启用。', noTasks: '暂无移动任务。', noFiles: '暂无可访问的团队文件。', open: '查看结果', read: '查看文件', cancel: '停止远程任务',
  confirm: '确认停止工作节点上的任务？', close: '关闭', desktop: '本地应用和电脑桌面操作需要在电脑上进行。',
  queued: '排队中', starting: '启动中', running: '运行中', settling: '正在结束', review: '待核查', succeeded: '已完成', cancelled: '已停止',
}
const en = {
  title: 'Mobile workspace', user: 'Workplace account', key: 'Account access key', signIn: 'Verify WeChat and sign in', signOut: 'Sign out',
  setup: 'Ask the administrator to configure the workplace HTTPS domain.', needsLogin: 'Use the WeChat and workplace accounts linked by your administrator.',
  expired: 'Access expired. Sign in again.', refused: 'This account cannot perform this operation.', offline: 'Connection lost. Access will be checked on reconnect.',
  failed: 'Service unavailable. Refresh to check the outcome.', ready: 'Connected', refresh: 'Refresh', tasks: 'Tasks and remote actions', files: 'Team files',
  libraryUnavailable: 'The team library is unavailable.', noTasks: 'No mobile tasks.', noFiles: 'No accessible team files.', open: 'View result', read: 'Read file', cancel: 'Stop remote task',
  confirm: 'Stop this task on the worker?', close: 'Close', desktop: 'Open DSH on your computer to use local applications and desktop controls.',
  queued: 'Queued', starting: 'Starting', running: 'Running', settling: 'Finishing', review: 'Needs review', succeeded: 'Completed', cancelled: 'Stopped',
}
module.exports = { zh, en }
