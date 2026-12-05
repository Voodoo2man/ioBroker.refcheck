# ioBroker.refcheck

[![NPM version](http://img.shields.io/npm/v/iobroker.refcheck.svg)](https://www.npmjs.com/package/iobroker.refcheck)
![Number of Installations](http://iobroker.live/badges/refcheck-stable.svg)
![Number of Installations](http://iobroker.live/badges/refcheck-installed.svg)

Refcheck scans stored ioBroker configurations for references to missing or incompatible objects. It reports the target, where it was used, and the check that found it. The automations do not need to run for Refcheck to inspect their stored configuration. Scans are read-only, but explicit, user-confirmed dashboard actions can repair or delete selected objects as described below.

<img src="admin/refcheck.png" alt="Refcheck dashboard" width="60%">

## Requirements and installation

- Node.js **22.19.0** or later, js-controller **7.2.5** or later, and Admin **8.3.15** or later.
- Install the published npm package via Admin UI or the command line with `iob url iobroker.refcheck`, then create an instance in Admin.
- Dashboard requests are accepted only from an enabled, running Admin instance and an explicit administrator identity supplied by that trusted instance: `system.user.admin` or a member of `system.group.administrator`. This works regardless of Admin authentication settings; a missing or unknown user identity is denied. Non-admin users must log in to Admin as an administrator to use dashboard actions. Batch alias deletion checks permissions as the validated Admin user. When Admin authentication is disabled, people who can reach Admin may be able to act without a login; do not expose Admin to untrusted users.

## Use Refcheck

Open **Refcheck** in the left navigation. The dashboard automatically discovers and selects an available Refcheck instance. The dashboard header shows only a compact integration status pill, with no finding count. Hover over or keyboard-focus the pill to review every integration's status and failure diagnostics. Sources with `not-installed` coverage remain in the details but are excluded from both pill counts. Each tab places a matching white header tile directly below the tabs. **Reference issues** shows scan status, date, source coverage, errors, progress, and the **Start scan** action; **Custom data points** and **Reference search** retain their check/search actions; **History** introduces saved scans while keeping its comparison controls in the page content. Set **Scan interval (minutes)** to a positive value for periodic scans; `0` disables the schedule. Requests written to `refcheck.<n>.scan` are controlled independently by that state's ioBroker ACL. The **Custom data points** tab checks `alias.0.*` and `0_userdata.0.*`, and also recognizes State objects in any namespace whose `common.desc` exactly matches an ioBroker Admin standard manual-creation description, including its bundled translations. This description is only a candidate marker, not proof of origin, non-use, or deletion eligibility. Its result badges use compact labels (**No match**, **Referenced**, and **Unclear**); counters and filter options retain descriptive status labels. The default review filter shows data points with no found reference and unknown candidates; use the **Referenced (confirmed)** filter to inspect confirmed matches as well. It searches exact ID values recursively in every object's stored `common` and `native` data, including enum members, and shows the matching object and field path. The longer “No reference found” status means no exact ID was found in the inspected data; it does not claim that a data point is unused. “Unknown” marks an uncertain candidate tied to that specific data point. The expandable source coverage section lists individual source statuses and diagnostics. Object traversal remains bounded, and unusually large inventories or unsupported script target IDs are reported as partial. A visible partial-coverage warning still applies when any source, inventory, or result list is incomplete or limited, and listed matches may also be incomplete. This reports stored text/configuration, not actual runtime access; click a candidate to page through its known match locations. From the details dialog, choose **Show in reference search** to search that exact ID across the broader reference sources. When references were found, a custom data point's details view also offers the option to open the existing **Dependency explorer** graph available from **Reference search**.

## What is checked

Built-in checks cover JavaScript, TypeScript, Blockly, vis-2, text2command, Matter, iot, Yahka, Alexa2, ECharts, aliases, scenes, scheduler, eventlist, iQontrol, and Aura. Refcheck checks configured local IDs and literal IDs in supported JavaScript foreign State/Object APIs without adding a JavaScript instance prefix. For the custom data point report, exact full IDs found in object `common`/`native` values, including enum members, or anywhere in scanned JavaScript/Blockly source count as references; source matches also include comments, strings, or assignments outside a recognized API call. Object matches show the owning object and precise field/array path. Recognized adapter configuration candidates also count. This reports whether an ID is present in stored object configuration or text, not whether code reaches or accesses it at runtime. An ID assembled only from fragments such as `prefix + name` is not a concrete match; dynamic expressions and wildcard/pattern selectors can make JavaScript coverage partial. A targetless dynamic candidate makes source coverage partial but cannot be attributed to an individual data point; unmatched targets are still shown as “no reference found,” not confirmed unused. The partial-coverage warning communicates that incomplete sources may have missed references. Empty or omitted required targets are reported separately. Aura scans are always marked partial because PIN-protected content is kept outside readable object states; dynamic iQontrol selectors, iQontrol target fields without a verified runtime consumer, and unverified Aura chart formats also remain outside complete coverage. The unverified iQontrol targets are shown only as uncertain hints. See the [source matrix](doc/en/sources.md) for detailed coverage.

An object counts as present even if its state value is `null`, `false`, or `0`. Check source coverage before treating an empty result as complete: unavailable or partially checked sources cannot prove that no problems exist. Findings retained from an incomplete scan are marked stale, and a failed scan does not replace the previous report. JavaScript source lines appear in eligible finding details; scripts are not executed or stored in reports or exports.

## Global reference search and history comparison

The dashboard's **Reference search** finds incoming references to an exact object ID across stored `common`/`native` values, recognized adapter configuration, and the built-in static sources. Use **Browse objects…** to open Admin's object list and select an existing object. A typed prefix narrows the list to matching IDs; selection fills the target field without starting a reference search. You can also type an exact object ID or prefix directly; the object-type selector continues to filter only the prefix suggestions, which are limited to 20 IDs. Results are searched and sorted across the retained result set on the server, then paginated in groups of 25; the temporary search index expires after two minutes and retains at most 20,000 matching references. The object-configuration scan no longer truncates the object-list response at 20,000 rows, so objects beyond that point are searched. Separate result, source, or traversal limits and failed or partial sources can still make coverage incomplete; no match is not proof that an object is unused. Plain JavaScript text-literal matches outside recognized reference calls are marked uncertain. Search and graph results expose bounded IDs, source and location metadata rather than configuration or script bodies, and are not saved to history.

The **Dependency explorer** uses an interactive SVG diagram with zoom and fit controls, draggable source nodes, a pannable canvas, keyboard-selectable nodes, hover-highlighted edges, and a location detail panel. The custom data point details view also provides “+” and “−” controls to scale only its graph between 50% and 200% in 25% steps; the dialog and page remain unchanged. The graph is labeled as a view of known incoming references and places source nodes outside the centered target, so direction is clear without arrowheads. Parallel edges fan out into separate lanes that end at distinct target ports; usage colors and each source node's usage-count summary remain visible, while uncertain and inactive edges keep dashed and faded styles. Expand a source object's incoming references from its detail panel; Back/Forward restores the previous focus views. Each view summarizes the currently displayed result page (up to 32 source nodes and 64 grouped edges); it is a bounded, stepwise impact explorer, not a complete runtime dependency graph. Native SVG is sufficient for this one-target-at-a-time view, so no graph layout dependency is added. The UI respects the operating system's reduced-motion preference.

The history comparison reports `new`, `resolved`, `unchanged`, or `not-verifiable` for saved finding summaries. It only calls an addition or disappearance new/resolved when both scans have complete, matching source coverage and untruncated summaries. Older version-1 snapshots without summaries, partial or changed coverage, and truncated summaries cannot verify a change. At most 1,000 compact finding summaries are stored per scan; raw configuration and script text are not added to history. Comparisons include active, non-stale issue findings regardless of the dashboard's ignore filter; disabled/inactive and stale findings are not classified as new or resolved.

## Understanding findings

The finding detail dialog keeps its meaning and suggested-action guidance collapsed by default; expand **Show guidance** to read it. These outcomes describe what Refcheck could verify; they are not all proof that something is broken.

| Outcome | Meaning | Suggested next step |
| --- | --- | --- |
| `missing` | No object was found for the configured ID. This usually indicates a broken reference when an active setting should point to a local object. | Check the ID and source setting. Restore or select the intended object; verify remote references at their source before treating them as missing. |
| `type-conflict` | An object exists, but its ioBroker object type does not match the expected type. The detail dialog shows the found type next to the expected type. | Compare both types and check whether the target or the configured reference is wrong. |
| `dynamic` | The target is assembled at runtime or contains a placeholder, so it cannot be checked as one fixed ID. This is a static-analysis hint, not automatically an error or failed lookup. | If the feature works, no change may be needed. Otherwise, inspect the runtime value and verify its resulting ID. |
| `unresolved` | Refcheck could not determine or confidently verify a local target, for example because a value is incomplete, uncertain, or outside the checked object tree. This alone does not prove the reference is broken. | Review the indicated setting and source coverage; verify intentional remote or optional references in their source. The Yahka “device without a data point binding” result is a setup hint, not a missing-object finding. |
| `invalid` | The source-specific check recognized an invalid or incomplete reference configuration; it did not classify the value by looking up a normal target object. Examples include an alias without a target, an alias pointing to another alias, or a Yahka binding without a usable target. | Correct the source setting only if that reference is intended. Do not create a placeholder object just to clear the result; the detail dialog gives specific guidance for these cases. |

An **Enum error** is a missing IoT reference in a `common.members[i]` entry under `enum.rooms.*` or `enum.functions.*`. Refcheck checks these members when `native.amazonAlexaV3` is enabled and `detectionMethod` is not `devices`. The finding detail can remove only that exact member after confirmation; Refcheck verifies it has not changed and starts a new scan afterward.

The dashboard supports search, filtering, sorting, scan history, and JSON export. The **Reference issues** list automatically loads the next findings page as you reach the bottom, with a **Load more** button as a manual fallback. Findings show their source, target, and location. Yahka settings, JavaScript script-object, Blockly Scripts-tab, and IoT source-settings links open in a new Admin tab, leaving Refcheck available; other Admin links open the related configuration or object when available. Blockly links open the Scripts tab for manual selection. The finding details group repair/navigation actions, other actions, ignoring, and destructive actions separately. Alias findings can be repaired through the object picker; a new scan starts after the target is changed. To delete an eligible alias from the Findings page, select the checkbox to the left of its row, then choose **Review deletion**; only current, active, non-ignored alias findings that the individual delete action allows can be selected, including unconfigured aliases. Otherwise-safe alias IDs may contain embedded ASCII spaces within a segment. You can also delete a single alias from its detail dialog. Batch deletions are limited to 25 aliases. Before the review dialog opens, the server rechecks the selection and creates a persistent JSON backup; the compact dialog lists aliases and targets, provides expandable reference and backup details, and offers a backup download. The dialog displays the selected count; deletion requires acknowledging the risk and further server-side revalidation, but no manual count entry. Backups remain in the instance data directory until manually removed or the instance data is removed; at most 32 are retained, with no automatic cleanup. On Windows, the backup directory and each backup file use a verified DACL restricted to the account running the adapter. File data and ACLs are flushed before a `MOVEFILE_WRITE_THROUGH` rename; deletion fails closed if these protections cannot be applied or verified. Only the selected `alias.0.*` source objects are deleted, never their targets. The backup contains object definitions, not state/history values. Restoring through Admin > Objects > Import may overwrite an existing object with the same ID: inspect the import preview and avoid replacing newer definitions. Because ioBroker has no atomic compare-and-delete operation, an external object change can still race the final check and deletion. A follow-up scan starts after the operation. Ignoring a finding only changes its dashboard view, not the referenced configuration.

## Public states

All paths are relative to `refcheck.<n>`. Output states are acknowledged.

| State | Type | Meaning |
| --- | --- | --- |
| `scan` | boolean | Write `true` with `ack: false` to request a scan. The adapter acknowledges by resetting it to `false`. |
| `status` | string | `idle`, `running`, `complete`, `partial`, `not-installed`, `skipped`, or `error`. |
| `lastScan` | number | Time of the last saved scan (Unix milliseconds), or `0` before the first. |
| `findings` | number | Non-ignored issue findings on active configurations; stale issues remain counted until verified again. |
| `hints` | number | Non-ignored dynamic or unresolved findings on active configurations. |

References from disabled adapter instances and disabled alias objects are retained as inactive findings for review and are excluded from the active finding and hint counts.

## Privacy

Scanning and object lookup stay inside ioBroker; Refcheck does not transmit configuration data externally. Reports and logs do not contain raw configuration dumps, script bodies, or conversion expressions. Finding IDs and locations may reveal the structure of your installation, so share JSON exports only with intended recipients.

## Changelog
### **WORK IN PROGRESS**

- (Voodoo2man) Expanded reference checks to additional adapters, custom data points, and larger inventories; incomplete coverage is reported.
- (Voodoo2man) Added global Reference search and the Dependency Explorer, with support for IDs containing spaces or parentheses.
- (Voodoo2man) Added history comparisons for scans with sufficiently complete and comparable coverage.
- (Voodoo2man) Improved dashboard status, navigation, responsive layouts, and finding details; instances are selected automatically and results load as needed.
- (Voodoo2man) Restricted dashboard actions to `system.user.admin` or administrator-group members; alias deletion rejected disabled or deleted objects while retaining verified backups.
- (Voodoo2man) Secured Windows batch alias backups and made their final move write-through.
- (Voodoo2man) Removed custom profile import support.

### 0.0.1 (2026-12-01)

- (Voodoo2man) Initial Version

## License

MIT. See [LICENSE](LICENSE).

Copyright (c) 2026 Voodoo2man <Voodoo2man@outlook.de>

<a href="https://www.paypal.com/donate/?hosted_button_id=3RJQGSJNRSHUJ">
  <img src=".github/Donate_eng.png" alt="Mit PayPal spenden" width="220">
</a>
