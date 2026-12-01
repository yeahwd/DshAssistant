---
kind: upgrade-guide
description: "Upgrade the group directory from flat departments to a company department tree."
---

# Workplace department hierarchy

English | [中文](guide.zh.md)

## Change

The group console reads versions 1 through 5 of `workplace_group_console` and writes version 6 when an administrator changes the directory or assistant distribution. Existing departments appear directly under their company. Version 3 records parent departments, branch moves and removal of an imported initial assignment. Member assignments and assistant distributions retain their original department IDs. Version 4 pins assistant dependencies, distinguishes direct and descendant targeting, and retains review history on rollback. Version 5 records guarded department deletion and retry receipts. Version 6 records department detail edits, leaders and idempotent member moves. Department IDs remain immutable. New departments and moved branches are limited to ten levels. Older servers must not serve a version 6 directory.

## Migration

1. Before the first write, stop the workplace server and back up its workplace storage using your deployment’s backup procedure. Keep the backup if an older server version may be needed.
2. Start the upgraded server. In **Organization and members**, select each company and check its departments and member counts. Open **Member and department assignments → Change parent department** to organize an existing branch. Check **View details** for direct counts before using **Delete department** on an empty department.
3. To return to the older server, restore the backup from before the first upgraded write. Account for subsequent directory changes and withdrawals before allowing employee access.
