/** Public protocol instructions contain no company configuration or credentials. */
import { integrationEn, integrationZh } from './integration-copy.ts'
import { escape as e } from './page.ts'

/** Render the private directory API's operation fields and token requirements.
 * @param language Interface locale.
 * @returns Escaped HTML for the public developer reference.
 */
export function directoryApiGuide(language: string): string {
  const c = language === 'en' ? integrationEn : integrationZh
  const read = [
    ['GetCompany', '{}'],
    ['GetDepartment / GetUser / GetGroup', '{"id":"…"}'],
    ['GetDepartments / GetUsers', '{"ids":["…"]}'],
    ['ListRootDepartments', '{"page":1,"pageSize":20}'],
    ['ListChildDepartments', '{"id":"…","descendants":false,"page":1,"pageSize":20}'],
    ['SearchDepartments / SearchUsers / ListGroups', '{"query":"…","page":1,"pageSize":20}'],
    ['ListDepartmentUsers', '{"department":"…","descendants":false,"status":"active"}'],
    ['ListGroupUsers', '{"id":"…","page":1,"pageSize":20}'],
    ['ListUserGroups', '{"user":"…","page":1,"pageSize":20}'],
  ]
  const write = [
    [
      'CreateDepartment / UpdateDepartment / DeleteDepartment',
      'revision, requestId; id (update/delete); name, parentId, leader (create/update)',
    ],
    [
      'CreateUser / UpdateUser',
      'requestId, name, username, userId, email, phone, employeeNumber, position, joinedOn, department, otherDepartments; target (update)',
    ],
    ['EnableUser / DeleteUser / DisableUsers', 'requestId, users[]'],
    ['CreateGroup / UpdateGroup', 'id, revision, name, description, users[]'],
    ['DeleteGroup', 'id, revision'],
  ]
  const rows = (items: string[][]) =>
    items
      .map(
        ([name, fields]) => '<dt><code>' + e(name ?? '') + '</code></dt><dd><code>' + e(fields ?? '') + '</code></dd>',
      )
      .join('')
  return (
    '<p>' +
    e(c.apiIntro) +
    '</p><pre>POST /open/directory/{operation}\nAuthorization: Bearer &lt;access_token&gt;\nContent-Type: application/json</pre><p>' +
    e(c.apiAccess) +
    '</p><p>' +
    e(c.apiResult) +
    '</p><h2>' +
    e(c.apiRead) +
    '</h2><dl>' +
    rows(read) +
    '</dl><h2>' +
    e(c.apiWrite) +
    '</h2><p>' +
    e(c.apiRevision) +
    '</p><dl>' +
    rows(write) +
    '</dl>'
  )
}
