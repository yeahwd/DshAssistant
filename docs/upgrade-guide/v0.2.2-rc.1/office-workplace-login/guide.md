---
kind: upgrade-guide
description: "Office Desktop now requires a private workplace account and opens an account-specific local workspace."
---

# Office Desktop workplace accounts

English | [中文](guide.zh.md)

## Change

Office Desktop requires a verified account from the configured workplace-server on every launch. Earlier builds opened one local workspace using public sign-in, a model key or the skip action. Each server, organization and username now has a separate data directory and browser storage. Previous local data remains in its original directory.

## Migration

1. Configure the [workplace directory](../../../../packages/identity/workplace-identity/README.md) and confirm that the employee can sign in to the group console.
2. Set `origin` in `~/.dsh-office/workplace.json` to the private identity origin, for example `{"origin":"https://office.example.org"}`. Use the Office home override if deployed. Open Office and sign in with the same username and password.
3. Confirm the employee workspace opens and that the bottom of the sidebar shows the expected username, company and role. To restore earlier local files or sessions, identify their owner first. Use Office’s category import to copy their selected data into the employee workspace. Keep the originals until that employee confirms the copies.
4. Stop writes and back up the account directory, department data and private model catalog. The server reads account ledger versions 1 through 5 and writes version 6, which retains company resource custody, withdrawal attempts and member login aliases with employment details, and custom roles with enrollment-bound department scopes. Version 6 also stores additional department identities, primary overrides, seat policies and exclusions, visibility rules and extensible module permissions. Existing eligible employees become manual seat allocations. Role changes take effect on the next authorization check, including existing sessions. Older servers cannot read version 6; do not downgrade the live ledger. Old servers must use the matching pre-upgrade backup. To return to the old server, restore the entire backup and reconcile subsequent revocations. Upgrade the workplace server, publish chat models under Models and connectors and grant access to the employee’s company. Existing client provider keys are not migrated to the server. Sign in again and select a published model in the conversation.
5. In **Access and delegation**, issue a temporary password and grant eligibility to a new employee. The employee sets a private password on the sign-in page. Check headquarters and subsidiary model access and verify that withdrawing eligibility blocks the next call from the same session.
6. For an employee with enterprise resources, select a recipient in the same company in the departure preview. Review external withdrawal attempts in Audit. After restoring an older backup, reconcile subsequent handovers and receipts against the source and the provider before admitting employees.
