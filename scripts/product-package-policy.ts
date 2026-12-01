/** Non-default package roles retained outside the experimental group. */

/** Product role that does not require a default runtime mount. */
export type ProductPackageCategory = 'optional' | 'sdk' | 'build' | 'test' | 'web-distribution' | 'declarations'

/** One explicitly maintained package role and its reason. */
export interface ProductPackagePolicy {
  /** Why this package remains outside the experimental group. */
  readonly reason: string
  /** The supported product role checked against its directory. */
  readonly category: ProductPackageCategory
}

/**
 * Exceptions to default runtime reachability, keyed by repository-relative package directory.
 * Optional integrations may be reached by an optional bundle without becoming default capabilities.
 */
export const PRODUCT_PACKAGE_POLICY: Readonly<Record<string, ProductPackagePolicy>> = {
  'packages/connector/connector-feishu': { category: 'optional', reason: 'Scoped Feishu connections in the optional office composition.' },
  'packages/connector/connector-oauth': { category: 'optional', reason: 'Configured OAuth provider in the optional office composition.' },
  'packages/client/ui-connectors': { category: 'optional', reason: 'Connection management in the optional office composition.' },
  'packages/client/ui-office-skills': { category: 'optional', reason: 'Skill management page loaded by the optional office composition.' },
  'packages/client/ui-office-experts': { category: 'optional', reason: 'Expert management page loaded by the optional office composition.' },
  'packages/client/ui-document-edit': { category: 'optional', reason: 'Markdown editor loaded by the office composition.' },
  'packages/document/document-editor-office': { category: 'optional', reason: 'Private Word editor deployment for the office composition.' },
  'packages/client/ui-library': { category: 'optional', reason: 'Library management and search page loaded by the optional office composition.' },
  'packages/storage/storage-workplace': { category: 'optional', reason: 'Tenant object storage in the optional workplace server profile.' },
  'packages/workflow/cloud-execution': { category: 'optional', reason: 'Isolated jobs in the workplace worker profile.' },
  'packages/bundle/workplace-worker': { category: 'optional', reason: 'Installable workplace worker profile layer.' },
  'packages/bundle/workplace-server': { category: 'optional', reason: 'Installable server profile layer for organization accounts and storage.' },
  'packages/identity/workplace-identity': { category: 'optional', reason: 'Explicit local organization account composition with a separate loopback origin.' },
  'packages/knowledge/library-local': { category: 'optional', reason: 'Local library provider loaded by the optional office composition.' },
  'packages/knowledge/library-tools': { category: 'optional', reason: 'Library tools loaded by the optional office composition.' },
  'packages/client/ui-memory': { category: 'optional', reason: 'Explicit memory management page loaded by the optional office composition.' },
  'packages/client/ui-office-home': { category: 'optional', reason: 'Office home presentation loaded only by the optional office composition.' },
  'packages/bundle/office-app': { category: 'optional', reason: 'Office composition explicitly selected over a Web profile.' },
  'packages/core/agent-tool-presentation': { category: 'optional', reason: 'Deprecated selector retained for existing executor configurations.' },
  'packages/browser-use/browser-use': { category: 'optional', reason: 'Service definition used by explicitly selected browser providers.' },
  'packages/computer-use/computer-use': { category: 'optional', reason: 'Service definition used by explicitly selected computer providers.' },
  'packages/lsp/lsp': { category: 'optional', reason: 'Service definition for deployment-configured language servers.' },
  'packages/lsp/lsp-stdio': { category: 'optional', reason: 'Requires an explicit server list and language-server executables.' },
  'packages/lsp/tool-lsp': { category: 'optional', reason: 'Model tools selected together with a configured LSP provider.' },
  'packages/ssh/ssh': { category: 'optional', reason: 'Explicit remote connection and helper configuration.' },
  'packages/ssh/ssh-helper-runtime': { category: 'optional', reason: 'Private executable carrier for explicitly configured SSH connections.' },
  'packages/ssh/fs-ssh': { category: 'optional', reason: 'Remote filesystem provider selected in an SSH composition.' },
  'packages/ssh/sandbox-ssh': { category: 'optional', reason: 'Remote confinement provider selected in an SSH composition.' },
  'packages/ssh/subprocess-ssh': { category: 'optional', reason: 'Remote process provider selected in an SSH composition.' },
  'packages/storage/storage-sqlite': { category: 'optional', reason: 'Persistent storage requires an explicit database path and backend selection.' },
  'packages/subagent/subagent-acp': { category: 'optional', reason: 'Requires a configured external ACP agent command.' },
  'packages/subagent/subagent-claude-code': { category: 'optional', reason: 'Separately installed native Claude Code agent integration.' },
  'packages/subagent/subagent-codex': { category: 'optional', reason: 'Separately installed native Codex agent integration.' },
  'packages/subagent/subagent-dsh-sdk': { category: 'optional', reason: 'Requires an explicitly configured external DSH home.' },
  'packages/context/tmux-context': { category: 'optional', reason: 'Context contribution requiring a tmux pane.' },
  'packages/fs/tool-str-replace-editor': { category: 'optional', reason: 'Explicit alternative to the default filesystem editing tools.' },
  'packages/fs/fs-observation-policy': { category: 'optional', reason: 'Read-before-mutation guard that a deployment enables on the disabled dsh-base row.' },
  'packages/sdk/client': { category: 'sdk', reason: 'Published TypeScript embedding client runs in the consumer process.' },
  'packages/typert/generator': { category: 'build', reason: 'Build-time generation of type metadata.' },
  'packages/test-support/agent-loop-testkit': { category: 'test', reason: 'Published agent-loop test harness.' },
  'packages/test-support/tool-testkit': { category: 'test', reason: 'Shared tool definition and execution fixtures for tests and benchmarks.' },
  'packages/test-support/client-runtime': { category: 'test', reason: 'Published browser plugin test harness.' },
  'packages/test-support/llm-mock-server': { category: 'test', reason: 'Published model-provider test server.' },
  'packages/test-support/llm-replay': { category: 'test', reason: 'Published recorded-model replay harness.' },
  'packages/test-support/loader-smoke': { category: 'test', reason: 'Published plugin Loader smoke-test harness.' },
  'packages/test-support/remote-mock': { category: 'test', reason: 'Published typed Remote test proxies.' },
  'packages/test-support/session-snapshot': { category: 'test', reason: 'Published Session snapshot replay harness.' },
  'packages/client/web': { category: 'web-distribution', reason: 'Browser boot kernel bundled into the Web distribution.' },
  'packages/client/ui-dockkit': { category: 'web-distribution', reason: 'Layout library bundled into the Web distribution.' },
  'packages/util/package-manifest': { category: 'declarations', reason: 'Shared package metadata declarations have no runtime mount.' },
}
