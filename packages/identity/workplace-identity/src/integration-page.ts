/** Reference-aligned identity cards, configuration steps and application details. */
import type { Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import type { WorkplaceIntegrations } from './integrations.ts'
import { integrationEn, integrationZh } from './integration-copy.ts'
import { escape as e } from './page.ts'

/** Responsive geometry shared by the identity and open-application pages. */
export const integrationStyle = `
.tenant-layout main:has(.integration-root){grid-template-columns:minmax(0,1fr)}.integration-root{--integration-line:#e6e9ee;min-width:0}.integration-root .panel{grid-template-columns:minmax(0,1fr)}.integration-root [hidden]{display:none!important}.integration-intro{color:#858b94;line-height:1.6;margin:0 0 24px}.integration-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}.integration-card{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:212px;background:var(--surface,#fff);border:1px solid var(--integration-line);border-radius:10px;padding:24px;text-align:center}.integration-logo{display:grid;place-items:center;width:48px;height:48px;border:1px solid var(--integration-line);border-radius:12px;color:#0a8dbd;background:#f4fbff;font-weight:500;font-size:23px}.integration-card h2{font-size:17px;margin:16px 0 8px}.integration-card p{margin:0 0 24px;color:#747b85;font-size:12px}.integration-card button{min-width:148px}.integration-toolbar,.integration-summary{display:flex;gap:12px;align-items:center;justify-content:space-between;margin-bottom:20px}.integration-toolbar h2,.integration-summary h2{margin:0}.integration-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.integration-root button{white-space:nowrap}.integration-root .panel{padding:24px;border-radius:10px}.integration-tag{display:inline-block;padding:2px 7px;border:1px solid #bae5d5;color:#0c9675;background:#f0fbf6;border-radius:3px;font-size:12px;margin-left:8px}.integration-tag.off{color:#888;border-color:#e0e3e8;background:#f7f8fa}.integration-tabs{display:flex;gap:24px;margin-bottom:20px;border-bottom:1px solid var(--integration-line)}.integration-tabs button{border:0;border-radius:0;padding:10px 0}.integration-tabs [aria-pressed=true]{color:#0b9b7a;border-bottom:2px solid #0bae88}.integration-steps{display:flex;gap:32px;padding:0 0 24px;margin:0 0 28px;border-bottom:1px solid var(--integration-line);list-style:none}.integration-steps li{color:#8b9198;display:flex;align-items:center;gap:8px}.integration-steps b{border:1px solid currentColor;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:12px}.integration-steps .active{color:#09a57e;font-weight:500}.integration-steps .active b{background:#0bb38a;color:white;border-color:#0bb38a}.integration-editor .panel{min-height:540px}.integration-editor fieldset{border:0;padding:0;margin:0;min-width:0}.integration-editor h3{font-size:14px;margin:28px 0 20px}.integration-field{display:grid!important;grid-template-columns:155px minmax(200px,440px);align-items:start;gap:16px;margin:20px 0!important}.integration-field>span{padding-top:8px;font-size:13px;color:#333}.integration-field input,.integration-field select,.integration-field textarea{width:100%;margin:0!important;box-sizing:border-box;min-height:34px;font:inherit}.integration-field textarea{height:90px;resize:vertical}.integration-field input[type=checkbox]{width:17px;min-height:17px}.integration-hint{max-width:800px;color:#868b93;font-size:12px;line-height:1.7}.integration-mapping{max-width:960px}.integration-mapping-row{display:grid;grid-template-columns:minmax(120px,1.4fr) 20px minmax(100px,1fr) 100px 32px;gap:10px;align-items:center;margin:12px 0}.integration-mapping-row input,.integration-mapping-row select{min-width:0;width:100%;box-sizing:border-box}.integration-map-extra{display:flex;gap:8px;margin:0 0 16px}.integration-map-extra input{max-width:180px}.integration-map-extra label{font-size:12px;color:#777}.integration-footer{position:sticky;bottom:0;background:var(--surface,#fff);padding:18px 24px;display:flex;gap:12px;border-top:1px solid var(--integration-line);z-index:2;margin-top:24px}.integration-footer button{min-width:108px}.integration-root dialog{width:min(600px,calc(100vw - 48px));border:0;border-radius:10px;padding:0;box-shadow:0 24px 80px #0003;max-height:calc(100dvh - 64px)}.integration-root dialog[open]{display:flex;flex-direction:column}.integration-root dialog>form{display:flex;flex-direction:column;min-height:0;overflow:hidden}.integration-root dialog>header,.integration-root dialog footer{flex-shrink:0}.integration-root dialog::backdrop{background:#0006}.integration-root dialog>header{padding:22px 24px;border-bottom:1px solid var(--integration-line);display:flex;align-items:center;justify-content:space-between}.integration-root dialog h2{margin:0;font-size:17px}.integration-root dialog>header button{border:0;font-size:22px;padding:0 6px}.integration-dialog-body{padding:20px 24px;overflow:auto;min-height:0}.integration-dialog-body .integration-field{grid-template-columns:130px 1fr}.integration-root dialog footer{border-top:1px solid var(--integration-line);display:flex;justify-content:flex-end;gap:12px;padding:16px 24px}.integration-root dialog footer button{min-width:88px}.integration-root dialog.wide{width:min(920px,calc(100vw - 48px))}.integration-endpoints{display:grid;grid-template-columns:1fr 1fr;gap:20px 32px;margin:24px 0}.integration-endpoints>div{display:grid;grid-template-columns:110px minmax(0,1fr);gap:12px}.integration-root code{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}.integration-root pre{overflow:auto;background:#f6f7f9;padding:16px;border-radius:5px;white-space:pre-wrap}.integration-scope{padding:16px;background:#f8f9fb;border:1px solid var(--integration-line);border-radius:6px;margin:16px 0}.integration-scope .scope-options{display:grid;grid-template-columns:1fr 1fr;gap:24px}.integration-scope .scope-list{max-height:180px;overflow:auto}.integration-scope label,.integration-checks label{display:flex;gap:8px;align-items:center;margin:8px 0}.integration-scope input,.integration-checks input{width:15px!important;min-height:15px}.integration-checks{display:flex;gap:24px;flex-wrap:wrap;margin:16px 0}.integration-rule-group{border:1px solid var(--integration-line);padding:16px;border-radius:6px;margin:16px 0;max-width:900px}.integration-empty{padding:58px 20px;text-align:center;color:#9197a1}.integration-status{margin:16px 0;padding:12px 16px;border-radius:6px;background:#eef9f4;color:#167559}.integration-status.error{background:#fff2f0;color:#b7473b}.integration-detail-section+.integration-detail-section{border-top:1px solid var(--integration-line);margin-top:28px;padding-top:28px}.integration-root td{vertical-align:middle}.integration-root .tablewrap{margin-bottom:16px}.integration-root .tablewrap code{max-width:220px;display:block}.integration-secret{width:100%;box-sizing:border-box;padding:12px;font-family:monospace}.integration-local{display:flex;gap:16px;align-items:center;padding:22px 24px;margin-bottom:24px;border:1px solid var(--integration-line);border-radius:10px;background:var(--surface,#fff)}.integration-local h2{font-size:15px;margin:0 0 6px}.integration-local p{margin:0;color:#818792}.integration-local>span:last-child{margin-left:auto}
@media(min-width:1700px){.integration-card{min-height:252px}.integration-field{grid-template-columns:155px minmax(240px,480px)}}@media(max-width:1150px){.integration-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.integration-endpoints{grid-template-columns:1fr}}@media(max-width:700px){.integration-grid{grid-template-columns:1fr}.integration-field,.integration-dialog-body .integration-field{grid-template-columns:1fr;gap:6px}.integration-steps{gap:12px;font-size:12px}.integration-mapping-row{grid-template-columns:1fr 20px 1fr 32px}.integration-mapping-row select[data-transform]{grid-column:1/4}.integration-summary{align-items:flex-start;flex-wrap:wrap}.integration-scope .scope-options{grid-template-columns:1fr}.integration-editor .panel{min-height:0}.integration-footer{padding:12px;flex-wrap:wrap}.integration-footer button{flex:1;min-width:110px}.integration-toolbar{flex-wrap:wrap}.integration-steps li{align-items:flex-start}.integration-steps b{flex-shrink:0}.integration-root .panel{padding:18px}}@media(pointer:coarse){.integration-root input,.integration-root select,.integration-root textarea{font-size:16px}}@media(prefers-color-scheme:dark){.integration-root{--integration-line:#353b44}.integration-card,.integration-root .panel,.integration-local,.integration-footer,.integration-root dialog{background:#20252d;color:#e4e8ed}.integration-field>span{color:#d1d7df}.integration-scope,.integration-root pre{background:#252b34}.integration-logo{background:#263746}.integration-status{background:#173b30}.integration-status.error{background:#482823}}
`
/** Render an authorized A2 page; all mutations use the dedicated same-origin integration API.
 * @param screen Console page identifier.
 * @param language Interface language.
 * @param directory Current memberships.
 * @param group Current department hierarchy.
 * @param service Integration owners.
 * @param token Current administrator session.
 * @param org Company being managed.
 * @returns Localized HTML with redacted configuration and progressively enhanced forms.
 */
export function integrationPage(
  screen: 'sources' | 'auth' | 'workbenches' | 'applications',
  language: string,
  directory: Directory,
  group: GroupOffice,
  service: WorkplaceIntegrations,
  token: string,
  org: string,
): string {
  const c = language === 'en' ? integrationEn : integrationZh,
    data = service.snapshot(token, org),
    departments = group.hierarchy(org).departments
  const people = directory
    .subjects()
    .filter(m => m.org === org && m.status === 'active')
    .map(m => ({
      id: m.user,
      name: directory.enterprise().people.find(p => p.user === m.user)?.name ?? m.user,
    }))
  const options = (values: readonly string[], labels: (value: string) => string = value => value) =>
    values.map(value => '<option value="' + e(value) + '">' + e(labels(value)) + '</option>').join('')
  const control = (name: string, label: string, type = 'text', required = false, extra = '') =>
    '<label class="integration-field" data-field="' +
    name +
    '"><span>' +
    e(label) +
    (required ? ' *' : '') +
    '</span><input name="' +
    name +
    '" type="' +
    type +
    '" ' +
    (required ? 'required ' : '') +
    extra +
    '></label>'
  const area = (name: string, label: string) =>
    '<label class="integration-field" data-field="' +
    name +
    '"><span>' +
    e(label) +
    '</span><textarea name="' +
    name +
    '"></textarea></label>'
  const select = (name: string, label: string, entries: string, required = false) =>
    '<label class="integration-field" data-field="' +
    name +
    '"><span>' +
    e(label) +
    (required ? ' *' : '') +
    '</span><select name="' +
    name +
    '"' +
    (required ? ' required' : '') +
    '>' +
    entries +
    '</select></label>'
  const deptOptions =
    '<option value="">' +
    e(c.selectDepartment) +
    '</option>' +
    departments.map(d => '<option value="' + e(d.id) + '">' + e(d.name) + '</option>').join('')
  const button = (action: string, label: string, attrs = '') =>
    '<button type="button" data-integration-action="' + action + '" ' + attrs + '>' + e(label) + '</button>'
  const sourceProviders = [
    'feishu',
    'dingtalk',
    'ad',
    'ldap',
    'wecom',
    'entra',
    'wecom-private',
    'wecom-service',
    'bridge',
  ] as const
  const authProviders = [
    'feishu',
    'dingtalk',
    'wecom',
    'ad',
    'ldap',
    'entra',
    'oidc',
    'oauth2',
    'saml',
    'cas',
    'jwt',
  ] as const
  const cards = (kind: string, providers: readonly (keyof typeof c)[]) =>
    '<div class="integration-grid" data-cards="' +
    kind +
    '">' +
    providers
      .map(
        provider =>
          '<section class="integration-card" data-provider-category="' +
          (['oidc', 'oauth2', 'jwt', 'cas', 'saml'].includes(provider) ? 'protocols' : 'preintegrated') +
          '"><span class="integration-logo" aria-hidden="true">' +
          e(c[provider].slice(0, 2)) +
          '</span><h2>' +
          e(c[provider]) +
          '</h2><p>' +
          e(kind === 'sources' ? c.directoryCard : c.authCard) +
          '</p>' +
          button(
            'new',
            kind === 'sources' ? c.chooseSource : c.chooseAuth,
            'data-provider="' +
              provider +
              '"' +
              ((kind === 'sources' && !data.providers.some(id => id === provider)) ||
              (kind === 'auth' && provider === 'wecom')
                ? ' disabled title="' + e(c.unavailable) + '"'
                : ''),
          ) +
          '</section>',
      )
      .join('') +
    '</div>'
  const mapping =
    '<p class="integration-hint">' +
    e(c.mappingHint) +
    '</p><div data-mapping class="integration-mapping"></div>' +
    button('add-mapping', c.addMapping) +
    '<details><summary>' +
    e(c.mappingTest) +
    '</summary>' +
    area('sample', c.sample) +
    button('mapping-test', c.mappingTest) +
    '<pre data-mapping-result hidden></pre></details>'
  const steps = screen === 'sources' ? [c.credentialStep, c.mappingStep, c.policyStep] : [c.credentialStep, c.rulesStep]
  const list =
    '<section class="panel" data-integration-list><div class="integration-toolbar"><h2>' +
    e(screen === 'applications' ? c.apps : c[screen]) +
    '</h2>' +
    button(
      'new',
      screen === 'applications'
        ? c.addApp
        : screen === 'workbenches'
          ? c.addBench
          : screen === 'sources'
            ? c.addSource
            : c.addAuth,
      'class="primary"',
    ) +
    '</div><div data-list-content></div></section>'
  const base =
    screen === 'sources' || screen === 'auth'
      ? list +
        (screen === 'auth'
          ? '<section class="integration-local"><span class="integration-logo" aria-hidden="true">ID</span><div><h2>' +
            e(c.privatePassword) +
            '</h2><p>' +
            e(c.privatePasswordHint) +
            '</p></div><span class="integration-tag">' +
            e(c.enabled) +
            '</span></section><div class="integration-tabs"><button type="button" data-category="preintegrated" aria-pressed="true">' +
            e(c.preintegrated) +
            '</button><button type="button" data-category="protocols" aria-pressed="false">' +
            e(c.protocols) +
            '</button></div>'
          : '') +
        cards(screen, screen === 'sources' ? sourceProviders : authProviders)
      : list
  const credentials =
    control('name', c.name, 'text', true, 'maxlength="128"') +
    control('description', c.description, 'text', false, 'maxlength="512"') +
    control('clientId', c.clientId) +
    control('secret', c.secret, 'password', false, 'autocomplete="new-password"')
  const sourceEditor =
    credentials +
    control('endpoint', c.endpoint, 'text', true) +
    select('rootDepartment', c.sourceRoot, deptOptions, true) +
    '<details data-source-settings><summary>' +
    e(c.authSettings) +
    '</summary>' +
    control('tenantId', c.tenantId) +
    control('tokenEndpoint', c.tokenEndpoint) +
    control('baseDN', c.baseDN) +
    control('filter', c.userFilter) +
    control('departmentFilter', c.departmentFilter) +
    '</details><p class="integration-hint">' +
    e(c.blockedEndpoint) +
    ': ' +
    e(data.allowedOrigins.join(', ')) +
    '</p>'
  const authEditor =
    credentials +
    control('tenantId', c.authTenantId) +
    '<p class="integration-hint" data-vendor-hint hidden>' +
    e(c.vendorProtocolHint) +
    '</p>' +
    control('discovery', c.discovery) +
    button('discover', c.discover) +
    control('issuer', c.issuer) +
    control('authorizationEndpoint', c.authorizationEndpoint) +
    control('tokenEndpoint', c.tokenEndpoint) +
    control('userinfoEndpoint', c.userinfoEndpoint) +
    control('jwksUri', c.jwksUri) +
    '<label class="integration-field" data-field="callback"><span>' +
    e(c.callback) +
    '</span><code data-callback></code></label>' +
    control('scope', c.scope) +
    select('tokenAuth', c.tokenAuth, options(['basic', 'post', 'none'])) +
    control('clockSkewSeconds', c.clockSkew, 'number', true, 'min="0" max="120"') +
    control('maxAgeSeconds', c.maxAge, 'number', true, 'min="1" max="3600"') +
    area('publicKey', c.publicKey) +
    '<details data-ldap-fields><summary>LDAP / AD</summary>' +
    control('baseDN', c.baseDN) +
    control('filter', c.userFilter) +
    '</details>'
  const policy =
    '<h3>' +
    e(c.schedules) +
    '</h3><p class="integration-hint">' +
    e(c.scheduleHint) +
    '</p>' +
    control('fullIntervalMinutes', c.fullInterval, 'number', true, 'min="0" max="525600"') +
    control('incrementalIntervalMinutes', c.incrementalInterval, 'number', true, 'min="0" max="525600"') +
    '<h3>' +
    e(c.protection) +
    '</h3><p class="integration-hint">' +
    e(c.protectionHint) +
    '</p>' +
    control('deletionLimit', c.memberLimit, 'number', true, 'min="0" max="100000"') +
    control('departmentDeletionLimit', c.departmentLimit, 'number', true, 'min="0" max="100000"') +
    '<p class="integration-hint">' +
    e(c.notificationsGap) +
    '</p>'
  const rules =
    '<h3>' +
    e(c.rules) +
    '</h3><p class="integration-hint">' +
    e(c.rulesHint) +
    '</p><div data-rules></div>' +
    button('add-rule-group', c.addGroup) +
    '<h3>' +
    e(c.unmatched) +
    '</h3>' +
    select(
      'unmatched',
      c.unmatched,
      '<option value="reject">' + e(c.reject) + '</option><option value="create">' + e(c.jit) + '</option>',
    ) +
    select('department', c.jitDepartment, deptOptions) +
    '<h3>' +
    e(c.mapping) +
    '</h3>' +
    mapping
  const editor = ['sources', 'auth'].includes(screen)
    ? '<section class="integration-editor" hidden data-integration-editor><div class="integration-toolbar"><div class="integration-actions">' +
      button('back', c.back) +
      '<h2 data-editor-title></h2></div><a data-config-guide target="_blank" rel="noreferrer">' +
      e(c.guide) +
      '</a></div><form data-config-form><div class="panel"><ol class="integration-steps">' +
      steps
        .map((label, i) => '<li data-step-label="' + String(i) + '"><b>' + String(i + 1) + '</b>' + e(label) + '</li>')
        .join('') +
      '</ol><fieldset data-step="0">' +
      (screen === 'sources' ? sourceEditor : authEditor) +
      '</fieldset><fieldset data-step="1" hidden>' +
      (screen === 'sources' ? mapping : rules) +
      '</fieldset>' +
      (screen === 'sources' ? '<fieldset data-step="2" hidden>' + policy + '</fieldset>' : '') +
      '</div><footer class="integration-footer">' +
      button('back', c.cancel) +
      button('previous', c.previous) +
      button('next', c.next, 'class="primary"') +
      button('save', c.save, 'class="primary"') +
      (screen === 'auth' ? button('save-enable', c.saveEnable, 'class="primary"') : '') +
      '</footer></form></section>'
    : ''
  const selector = (key: string, title: string) =>
    '<section class="integration-scope" data-scope="' +
    key +
    '"><h3>' +
    e(title) +
    '</h3><label><input type="checkbox" data-scope-all>' +
    e(c.all) +
    '</label><p class="integration-hint">' +
    e(c.noSelection) +
    '</p><div class="scope-options"><div><b>' +
    e(c.departments) +
    '</b><div class="scope-list">' +
    departments
      .map(d => '<label><input type="checkbox" data-scope-department value="' + e(d.id) + '">' + e(d.name) + '</label>')
      .join('') +
    '</div></div><div><b>' +
    e(c.users) +
    '</b><div class="scope-list">' +
    people
      .map(p => '<label><input type="checkbox" data-scope-user value="' + e(p.id) + '">' + e(p.name) + '</label>')
      .join('') +
    '</div></div></div></section>'
  const appSettings =
    area('redirects', c.redirects) +
    area('logoutRedirects', c.logoutRedirects) +
    control('backchannelLogout', c.backchannelLogout) +
    '<h3>' +
    e(c.grants) +
    '</h3><div class="integration-checks">' +
    (
      [
        ['client_credentials', c.clientCredentials],
        ['authorization_code', c.authCode],
        ['refresh_token', c.refreshToken],
      ] as const
    )
      .map(
        ([value, label]) => '<label><input type="checkbox" name="grant" value="' + value + '">' + e(label) + '</label>',
      )
      .join('') +
    '</div><div class="integration-checks">' +
    ['openid', 'profile', 'email', 'phone', 'directory.read', 'directory.write']
      .map(
        value =>
          '<label><input type="checkbox" name="app-scope" value="' +
          value +
          '">' +
          e(value === 'directory.read' ? c.directoryRead : value === 'directory.write' ? c.directoryWrite : value) +
          '</label>',
      )
      .join('') +
    '</div>' +
    control('accessTtl', c.accessTtl, 'number', true, 'min="60" max="86400"') +
    control('idTtl', c.idTtl, 'number', true, 'min="60" max="86400"') +
    control('refreshTtl', c.refreshTtl, 'number', true, 'min="300" max="2592000"') +
    '<p class="integration-hint">' +
    e(c.visibleHint) +
    '</p>' +
    selector('directoryScope', c.directoryScope) +
    selector('visibleTo', c.visibleTo)
  const modalBody =
    screen === 'applications'
      ? '<span class="integration-logo" aria-hidden="true">▦</span>' +
        control('name', c.name, 'text', true, 'maxlength="128"') +
        control('description', c.description) +
        '<div data-app-settings>' +
        appSettings +
        '</div>' +
        control('enabled', c.enabled, 'checkbox')
      : select(
        'provider',
        c.benchProvider,
        options(['feishu', 'dingtalk', 'jwt'], v => c[v as 'feishu']),
      ) +
        control('name', c.name, 'text', true) +
        control('description', c.description) +
        select(
          'source',
          c.benchSource,
          data.auth.map(s => '<option value="' + s.id + '">' + e(s.name) + '</option>').join(''),
          true,
        ) +
        select(
          'landing',
          c.benchLanding,
          options(['assistants', 'knowledge', 'account'], v => c[v as 'assistants']),
        ) +
        control('enabled', c.enabled, 'checkbox') +
        '<p class="integration-hint">' +
        e(c.benchHint) +
        '</p>'
  const modal =
    '<dialog data-edit-dialog><header><h2 data-modal-title></h2>' +
    button('close-dialog', '×', 'aria-label="' + e(c.close) + '"') +
    '</header><form data-modal-form><div class="integration-dialog-body"><div data-dialog-status role="status" tabindex="-1" hidden></div>' +
    modalBody +
    '</div><footer>' +
    button('close-dialog', c.cancel) +
    button('modal-save', c.save, 'class="primary"') +
    '</footer></form></dialog>'
  const intro =
    screen === 'sources'
      ? c.sourceIntro
      : screen === 'auth'
        ? c.authIntro
        : screen === 'workbenches'
          ? c.benchIntro
          : c.appIntro
  return (
    '<section class="integration-root" data-integration-screen="' +
    screen +
    '" data-session="' +
    e(token) +
    '" data-org="' +
    e(org) +
    '" data-copy="' +
    e(JSON.stringify(c)) +
    '" data-state="' +
    e(JSON.stringify(data)) +
    '"><p class="integration-intro">' +
    e(intro) +
    '</p><div data-integration-status role="status" tabindex="-1" hidden></div><div data-integration-base>' +
    base +
    '</div>' +
    editor +
    '<section data-application-detail hidden></section>' +
    modal +
    '<dialog data-result-dialog class="wide"><header><h2 data-result-title></h2>' +
    button('close-result', '×', 'aria-label="' + e(c.close) + '"') +
    '</header><div class="integration-dialog-body"><div data-dialog-status role="status" tabindex="-1" hidden></div><div data-result-content></div></div><footer>' +
    button('close-result', c.close) +
    '</footer></dialog></section>'
  )
}
