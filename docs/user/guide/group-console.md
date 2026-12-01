---
description: "Configure group administration and distribute approved document assistants in a private workplace."
---

# Group office console

English | [中文](group-console.zh.md)

## Summary

An administrator can manage one company with the existing workplace account configuration. A private group mapping grants headquarters explicit access to other companies. Members keep their existing organization, private objects and document permissions. The [server profile](../../../packages/bundle/workplace-server/README.md) provides the account listener and durable storage.

## Daily headquarters administration

In **Organization overview**, select **View group and company operations** to see the companies you manage, active members, model access coverage and pending distributions. Open a request to review its version, department and available approval actions in the responsible company. Recent activity comes from the selected company.

In **Organization and members → Organization directory**, the current company’s department tree and member table share one workspace. Use the company selector for another authorized company. Search people or department names, then choose direct members or include child departments. The **Account status** header filters status and role. **Columns** shows roles or hides contact fields. Check rows and use **Bulk actions** to import or export the current list or selected members. Selection survives pagination and resets when the company or filters change. The footer shows totals and pages.

Choose **Add** above the tree, or open a node's action menu and select **Add subdepartment**. **View details** shows direct members and immediate subdepartments; select a child to open its details. **Delete department** requires an empty department with no active resource or policy references. The confirmation dialog explains any blocker. To move a branch, expand **Member and department assignments → Change parent department**. Member assignments and assistant distributions retain their department IDs.

For one employee, choose **Add member** and fill in the name, primary department and at least one login identifier. Expand **More information** for the immutable user ID and employment fields. Choose **Edit** in a row to update contact and employment fields in the drawer; refresh before retrying a stale edit. **More → Change department** changes the primary department, and **More → Details and permissions** manages passwords and seats. After creation, use **View member** to issue an initial password, then assign a seat. Invitation delivery remains unavailable without a notification provider.

In **Role management**, select a built-in or custom role on the left and inspect its members and management scopes on the right. **Add role** has three steps: name and description, permissions, and optional members. Enable **Permission delegation** to create child roles limited to parent permissions. Assign entire-company, own-department-with-descendants, or selected-department-with-descendants scopes; department structure management requires the entire company. Remove members individually or in bulk while retaining at least one super administrator. Custom permissions cover member profiles, departments and membership, and employee seats. Model configuration, publishing and security policies remain with super administrators. The private edition does not offer company creator transfer or third-party application administrator assignment.

In **Seat management**, review the impact before assigning or releasing a seat. **Client configuration** controls the portal greeting, landing rules, department agent access and new document invitations. If multiple landing rules match, the lowest priority number wins.

Organization and members has four entries: Organization directory, Directory sources, Authentication sources and Directory visibility. Add and import members from the directory. Pages share navigation; the current group expands and the current page is highlighted. Long menus scroll independently while the account remains visible at the bottom. On narrow screens, expand Navigation. Directory visibility explains current company restrictions; the three custom directory rule types are unavailable.

## Configure the deployment

Set `DSH_WORKPLACE_GOVERNANCE=1` and start the workplace-server profile. To link companies, set `DSH_WORKPLACE_GROUP_FILE` to the absolute path of a private JSON file. Names in `org` and account IDs must match the provisioning directory. Restart the profile to apply mapping changes. The following example permits headquarters administration for two existing companies.

```json
{
  "name": "Example Group",
  "headquarters": "hq",
  "administrators": ["hq-admin"],
  "companies": [{"org":"hq","name":"Headquarters"},{"org":"east","name":"East Company"}],
  "auditors": [], "operators": [],
  "delegations": [{"user":"east-admin","org":"hq","expires":"2027-01-01T00:00:00Z"}],
  "baseline": {"models":["internal office"],"connectors":[],"maxActiveJobs":4,"retentionDays":null}
}
```

Optional auditors can read and export their own company’s audit metadata. Optional operators can see registered local services. Neither role grants policy edits or document access. A delegate must hold an active administrator role. Omitting the optional delegations array grants no temporary cross-company access. The optional baseline caps each company's model routes, connector routes, concurrent jobs and retention days. A newly provisioned company's local allowlists still start empty. A company can restrict the baseline further. A company administrator can change policy, restore access and download the company roster. Headquarters management access alone grants no private document reads.

## Publish a model to employees

1. As a headquarters model administrator, open the group model catalog under **AI resources → Models** and add a model. Enter the stable model ID, employee-facing display name, upstream model name, OpenAI-compatible base URL including its version path, and server API key. Set the context window and maximum output tokens, select publication to the group baseline, and save.
2. Find the model in the company access matrix and select the status in the intended company column. This opens that company's model authorization page. Check the company and use its grant or revoke action to change access.
3. Employees sign in to Office Desktop on Mac with their company accounts, select a model beside the chat input, and send a message. The workplace server checks access and calls the upstream provider. Revoking company access rejects subsequent requests immediately. Open clients refresh the model list every 30 seconds by default.

## Publish a document assistant

1. Enable team collaboration in the private object service settings. In the team library, share the source document and grant read permission to the intended employees. Each invitee accepts the invitation.
2. In **Organization and members**, create a department, select an active employee and assign the department. The local directory supports one current department per employee.
3. In **Enterprise agents → Agents**, an administrator in the source company selects an accessible document and department, enters the assistant title and version, and submits. The submission pins the accepted source revision.
4. A different authorized administrator reviews the version and department, then approves publication. Releasing a newer version for the same title and department withdraws its predecessor. Each change and its audit entry share a durable company revision.
5. The employee can open the source or find passages. A governed, host-bound Agent can list available assistants and read the approved source with `read_department_assistant`. Its tool result includes the document name and revision. Normal model admission also applies.
6. Transfer the employee or withdraw the distribution. The next read checks department assignment, live distribution and underlying document access. Restoring a revoked account requires a fresh assignment. Historical conversations and previously downloaded bytes retain their content.

## Usage, audit and recovery

**Subscriptions and usage → Usage details → View full reconciliation statement** reads the company worker ledger. Reserved or settled internal units and the remaining allowance are available when metering is configured. **Enterprise settings → Deployment operations** shows which local services are registered. **Logs → Administrator log** filters membership, policy and directory changes by actor and outcome and exports the matching JSON records. The console does not calculate currency charges.

Back up the identity directory, the workplace SQLite database including the group ledger, the private object store and the group mapping together with the writer stopped. Before opening a restored deployment, reconcile later account and document revocations, company delegations, department transfers and distribution withdrawals. Real identity synchronization, multi-company employee positions and production recovery objectives require additional integration.
