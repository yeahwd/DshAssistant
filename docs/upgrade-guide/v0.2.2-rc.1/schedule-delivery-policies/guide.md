---
kind: upgrade-guide
description: "Schedule writes version-3 task stores, which older schedule readers reject."
---

# Schedule task storage and delivery policies

English | [中文](guide.zh.md)

## Change

Schedule reads version-1 and version-2 stores without rewriting them at open, and writes version 3 on the next task mutation. Version 3 stores optional resource references and retains an unconfirmed-delivery timestamp when `deliveryFailurePolicy: pause` pauses a task. Older readers reject the version-3 store; there is no downgrade writer. Session log formats and SQLite physical schema are unchanged.

The office bundle selects `overlapPolicy: forbid`, `missedExecutionPolicy: latest`, and `deliveryFailurePolicy: pause`. Every task waits for its previous execution, including tasks that create a fresh conversation. An unconfirmed delivery pauses its plan; it does not cancel a message already delivered. Other compositions keep their existing defaults unless configured explicitly.

## Migration

1. Stop the Host and back up its Schedule storage using the configured backend before the first write. Preserve Session history alongside it.
2. Review the three policy fields in the profile or office overlay. `missedExecutionPolicy: skip` advances occurrences already overdue at Host startup without sending them; it does not skip normal timer latency.
3. After an unconfirmed delivery, inspect the target conversation and any external result before choosing Run now or Resume. Pausing prevents later automatic attempts, but cannot undo an already-enqueued message or make separate storage commits atomic.
4. Keep the upgraded reader after version-3 writes. Restore a pre-upgrade backup only with the Host stopped and after reconciling effects since that backup; do not delete current task or Session data to bypass version checks.
