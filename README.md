# ioBroker.refcheck

Refcheck scans stored ioBroker configurations for references to missing or incompatible objects. It reports the target, where it was used, and the check that found it. The automation does not need to run. Refcheck does not repair or modify the configurations it scans.

<img src="admin/refcheck.png" alt="Refcheck dashboard" width="60%">

## Requirements and installation

- Node.js **22.19.0** or later, js-controller **7.2.5** or later, and Admin **8.3.15** or later.
- This version is not published yet. To install it locally, run `npm ci`, `npm run build`, and `npm pack`, then install the resulting `iobroker.refcheck-0.0.1.tgz` with `iobroker url /absolute/path/to/iobroker.refcheck-0.0.1.tgz` and add an instance in Admin.
- With Admin authentication disabled, only an enabled, running Admin instance can access the dashboard. When authentication is enabled, sign in as an enabled `admin` or administrator-group member.

## Use Refcheck

Open **Refcheck** in the left navigation, select an instance, and choose **Start scan**. Set **Scan interval (minutes)** to a positive value for periodic scans; `0` disables the schedule. Requests written to `refcheck.<n>.scan` are controlled independently by that state's ioBroker ACL. The **Unused custom data points** tab checks `alias.0.*` and `0_userdata.0.*`. Its result badges use compact labels (**No match**, **Referenced**, and **Unclear**); counters and filter options retain descriptive status labels. The default review filter shows data points with no found reference and unknown candidates; use the **Referenced (confirmed)** filter to inspect confirmed matches as well. It searches exact ID values recursively in every object's stored `common` and `native` data, including enum members, and shows the matching object and field path. The longer “No reference found” status means no exact ID was found in the inspected data; it does not claim that a data point is unused. “Unknown” marks an uncertain candidate tied to that specific data point. A visible partial-coverage warning still applies when any source, inventory, or result list is incomplete or limited, and listed matches may also be incomplete. This reports stored text/configuration, not actual runtime access; click a candidate to page through its known match locations.

## What is checked

Built-in checks cover JavaScript, TypeScript, Blockly, vis-2, text2command, Matter, iot, Yahka, Alexa2, ECharts, and aliases. Refcheck checks configured local IDs and literal IDs in supported JavaScript foreign State/Object APIs without adding a JavaScript instance prefix. For the custom data point report, exact full IDs found in object `common`/`native` values, including enum members, or anywhere in scanned JavaScript/Blockly source count as references; source matches also include comments, strings, or assignments outside a recognized API call. Object matches show the owning object and precise field/array path. Recognized adapter configuration candidates also count. This reports whether an ID is present in stored object configuration or text, not whether code reaches or accesses it at runtime. An ID assembled only from fragments such as `prefix + name` is not a concrete match; dynamic expressions and wildcard/pattern selectors can make JavaScript coverage partial. A targetless dynamic candidate makes source coverage partial but cannot be attributed to an individual data point; unmatched targets are still shown as “no reference found,” not confirmed unused. The partial-coverage warning communicates that incomplete sources may have missed references. Empty or omitted required targets are reported separately. See the [source matrix](doc/en/sources.md) for detailed coverage.

An object counts as present even if its state value is `null`, `false`, or `0`. Check source coverage before treating an empty result as complete: unavailable or partially checked sources cannot prove that no problems exist. Findings retained from an incomplete scan are marked stale, and a failed scan does not replace the previous report. JavaScript source lines can be viewed on demand; scripts are not executed or stored in reports or exports.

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

The dashboard supports search, filtering, sorting, scan history, and JSON export. Findings show their source, target, and location. JavaScript script-object, Blockly Scripts-tab, and IoT source-settings links open in a new Admin tab, leaving Refcheck available; other Admin links open the related configuration or object when available. Blockly links open the Scripts tab for manual selection. The finding details group repair/navigation actions, other actions, ignoring, and destructive actions separately. Alias findings can be repaired through the object picker; a new scan starts after the target is changed. Eligible alias errors also offer deletion of the entire alias object after an explicit confirmation; deletion starts a new scan. Ignoring a finding only changes its dashboard view, not the referenced configuration.

## Public states

All paths are relative to `refcheck.<n>`. Output states are acknowledged.

| State | Type | Meaning |
| --- | --- | --- |
| `scan` | boolean | Write `true` with `ack: false` to request a scan. The adapter acknowledges by resetting it to `false`. |
| `status` | string | `idle`, `running`, `complete`, `partial`, `not-installed`, `skipped`, or `error`. |
| `lastScan` | number | Time of the last saved scan (Unix milliseconds), or `0` before the first. |
| `findings` | number | Non-ignored issue findings on active configurations; stale issues remain counted until verified again. |
| `hints` | number | Non-ignored dynamic or unresolved findings on active configurations. |

## Custom profiles

Use **Profiles → Import profile** to check additional local IDs from stored adapter configuration. Enable the profile and start a scan. Adapter packages can also provide profiles that Refcheck discovers automatically. Start with the [example profile](profiles/example.json); the [profile schema](profiles/profile.schema.json) lists supported options. Refcheck does not execute profile code or call URLs, and rejects secret-like state IDs. Profiles and scan reports are stored separately for each Refcheck instance.

## Privacy

Scanning and object lookup stay inside ioBroker; Refcheck does not transmit configuration data externally. Reports and logs do not contain configuration dumps, script bodies, conversion expressions, or credentials. Finding IDs and locations may reveal the structure of your installation, so share JSON exports only with intended recipients.

## License

MIT. See [LICENSE](LICENSE).

<a href="https://www.paypal.com/donate/?hosted_button_id=3RJQGSJNRSHUJ">
  <img src=".github/Donate_eng.png" alt="Mit PayPal spenden" width="220">
</a>

## Changelog

### **WORK IN PROGRESS**

- (Voodoo2man) Added an on-demand review of custom data point references under alias.0.* and 0_userdata.0.*, with exact recursive `common`/`native` object checks, enum member locations, and separate no-reference-found/unknown statuses.
- (Voodoo2man) Deduplicated identical custom data point reference locations in the detail view.
- (Voodoo2man) Added built-in checks for nine ioBroker sources and support for declarative JSON profiles.
- (Voodoo2man) Improved findings with clear, collapsible guidance, source context, new-tab navigation for JavaScript, Blockly, and IoT settings, direct alias-target repair, confirmed deletion of invalid alias objects, and grouped finding actions.
- (Voodoo2man) Classified missing IoT enum members as Enum errors and added confirmed removal of the exact stale member.
- (Voodoo2man) Improved dashboard search, filtering, scan history, JSON export, translations, and responsive layout, including wrapped source coverage diagnostics.
- (Voodoo2man) Refined JavaScript and Blockly reference detection, increased bounded scan limits, and rejected secret-like profile IDs.
