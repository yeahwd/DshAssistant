---
description: "Import local skill instructions, inspect missing programs, and keep the installed version when a replacement is rejected. Enablement and removal survive restarting the optional office profile."
kind: "package-reference"
---

# @deepseek-ai/dsh-office-skills

English | [中文](README.zh.md)

<a id="summary"></a>
## Summary

Import local skill instructions, inspect missing programs, and keep the installed version when a replacement is rejected. Enablement and removal survive restarting the optional office profile.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The [office bundle](../../bundle/office-app/README.md) supplies the library. Import an absolute Host directory containing `SKILL.md`, or that file itself. Imports copy supporting files without running scripts. The skill frontmatter name is its invocation identity; a separate library identity and conflict token protect edits. Updates require the same name and append a numbered version. Existing filesystem skills remain read-only; executable npm bundles use the existing plugin manager.

Declare prerequisites under `metadata.dsh.requires`, with `commands` containing executable names and `bundles` containing enabled bundle package names. Missing prerequisites keep the installation visible as unavailable and exclude it from discovery and direct loading. Checks use the current Host subprocess provider and live plugin inventory. Expert preparation and every model step repeat admission through the existing skill service.

Inspect a local bundle before importing to list executable resources, selected instruction patterns and missing prerequisites with file and line references. The check neither installs nor executes resources. It can miss risks and flag harmless text; an empty result is not a security certification or an execution permission. Version history exposes retained instructions without changing the selected version.

Set positive `maxFiles`, `maxBytes` and `maxInstructionBytes` limits. The optional `directory` selects private resource storage; omission uses `$DSH_HOME/office-skills`. Imported resources and the `office_skills` storage domain must be backed up together. Re-enable the bundle to restore retained installations. Removing a skill hides it from future calls but retains resources referenced by task history.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Copied directories are validated by the filesystem skill provider before one metadata write selects the current version. Failed validation or writes discard only the unpublished directory. Writes serialize and finish before unload closes storage. Catalog invalidation occurs after commits and before model steps; direct loads recheck prerequisites. The owner Remote is unavailable to shared-session guests.

</details>

<a id="model-experience"></a>
## Model Experience

Indirectly, through the existing skill catalog and logged instruction loads.

#### KV Cache effect

Changes to available skill descriptions or loaded instructions change future request content. Importing without invoking adds no instruction body to the request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Imports accept local directories only, not archives or remote marketplaces. Symlinks and special files are rejected. Dependency checks establish executable presence and plugin activation, not program version compatibility or remote-workspace readiness. Already loaded instructions stay in task history after disablement. Resources and tombstones are retained without automatic garbage collection; an interrupted import may leave an unpublished directory. Unmanaged filesystem sources keep their existing dependency semantics.

<a id="dev-note"></a>
### Dev Note

None.
