# ioBroker.refcheck

[![NPM version](http://img.shields.io/npm/v/iobroker.refcheck.svg)](https://www.npmjs.com/package/iobroker.refcheck)
![Number of Installations](http://iobroker.live/badges/refcheck-stable.svg)
![Number of Installations](http://iobroker.live/badges/refcheck-installed.svg)

Refcheck finds references to missing, incompatible, or uncertain objects in saved ioBroker configurations. It checks stored data without running automations and shows where a reference was found.

<img src="admin/refcheck.png" alt="Refcheck dashboard" width="60%">

## Requirements and installation

- Node.js **22.19.0** or later, js-controller **7.2.5** or later, and Admin **8.3.15** or later.
- In Admin, open the adapter installation dialog, select **Custom**, enter `iobroker.refcheck`, and click **Install**. Enable **Create instance if none exists** or create a Refcheck instance afterward. Alternatively, install from the command line with `iob url iobroker.refcheck`, then create an instance if needed.
- Dashboard actions require a running Admin instance and an administrator identity (`system.user.admin` or a member of `system.group.administrator`). If Admin authentication is disabled, anyone who can reach Admin may be able to use these actions; do not expose Admin to untrusted users.

## Using Refcheck

Open **Refcheck – Reference Check** in the Admin navigation and start a scan from **Reference issues**. Refcheck initially selects an available instance; use the instance selector to switch between enabled Refcheck instances. Set **Scan interval (minutes)** to a positive number for periodic scans; `0` disables the schedule.

The dedicated Admin tab provides cross-adapter searches, dependency graphs, and scan comparisons without crowding the instance settings. It contains **Custom data points**, **Reference search**, and **History**:

- **Custom data points** checks `alias.0.*`, `0_userdata.0.*`, and State objects marked with an ioBroker Admin manual-creation description. The description identifies candidates but does not prove their origin or use. Refcheck searches exact IDs in stored object configuration, including enum members, and in supported script sources. A match means the ID appears in stored data; it does not prove that automation uses it at runtime. Plain-text matches can include comments or string literals. **No reference found** does not prove a data point is unused; **Unclear** marks a candidate whose reference could not be verified.
- **Reference search** finds incoming references to an exact object ID across stored configuration and supported sources. You can browse for an object or enter its ID. The **Dependency explorer** shows known incoming references; it is not a complete runtime dependency graph.
- **History** compares saved scans. Each new history entry retains compact per-source coverage reasons and intentional exclusions; older entries may not contain reasons. Refcheck reports a finding as new or resolved only when both scans have complete, comparable coverage; otherwise the change is not verifiable.

### Scan settings

Use the checkboxes to include or exclude instances and JavaScript folders or scripts from the reference-issues scan. A script can be re-enabled inside an excluded instance or folder; its siblings remain excluded. The **−** button excludes the entire instance or branch. Mixed checkbox states show when a selection contains both included and excluded descendants. Save changes before the next scan.

Scan settings do not restrict **Reference search**, **Custom data points**, or deletion safety checks. Exclusions make scan coverage incomplete, so review coverage before interpreting results.

## Coverage and findings

Built-in sources include JavaScript, TypeScript, Blockly, vis-2, text2command, Matter, iot, Yahka, Alexa2, ECharts, aliases, scenes, scheduler, eventlist, iQontrol, and Aura. Refcheck checks stored configuration, not runtime behavior; scripts are never executed. JavaScript source processing is capped at 100,000 script objects; larger lists are reported as partial. The supported controller object-query APIs have no per-query row limit, so this cap may not prevent the database client from materializing all matching rows. Some dynamic IDs and source formats cannot be verified completely, and Aura is always partial because PIN-protected content is not readable. The dashboard reports incomplete or limited coverage; see the [source matrix](doc/en/sources.md) for support and limitations by source. A missing match is not proof that an object is unused.

Supported adapters that are not installed are listed separately in the scan coverage. They do not make a **Reference issues** scan partial; exclusions and failures still affect overall coverage. After a partial reference-issues scan, the ioBroker log reports deliberate exclusions at info level and warns about other incomplete sources and common causes; check the dashboard's scan coverage for further details. The warning limits the number of entries and avoids logging configuration values. Failed scans log whether a source failed, the scan timed out, or the report could not be saved; recognized filesystem error codes can help diagnose storage permissions or capacity. Error messages and configuration values are not included in these failure logs.

| Finding         | Meaning                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| `missing`       | No object was found for the configured ID. Verify the ID and source setting.                                |
| `type-conflict` | An object exists, but its type differs from the expected type.                                              |
| `dynamic`       | A target is assembled at runtime or contains a placeholder, so it cannot be checked as one fixed ID.        |
| `unresolved`    | Refcheck could not confidently determine a local target. This alone does not prove the reference is broken. |
| `invalid`       | A source-specific setting is incomplete or invalid, such as an alias without a target.                      |

Finding details show the source and location and provide guidance and navigation where available. For Text2Command rule findings, the location shows only the saved rule name, not trigger phrases or configuration paths. Instance-wide Text2Command findings are labeled as global settings and are not attributed to any rule. Aura read and write references to the same data point in the same widget field appear as one finding with usage `read/write`, including in previously saved reports. Reusing the same group definition or renaming a widget does not add another finding for that field. Different widget fields remain separate. Incomplete scans may retain findings as stale for review; stale findings are marked and excluded from active counts. A failed scan does not replace the previous report, and the dashboard distinguishes source, timeout and storage failures. Disabled-instance findings are shown as inactive and are excluded from active finding counts.

Ignore rules can be changed after the current scan or alias deletion finishes. JavaScript finding identities are independent of comment, whitespace, line and column changes. Identical calls are distinguished by occurrence order. To avoid silently ignoring a different call after a script's code changes, affected findings may receive new identities; review their ignore settings again. Existing unique findings retain their ignored status when migrated, while old duplicate findings are migrated only when their positions still match. Up to 2,000 JavaScript reference identities can be retained for ignored findings. If this limit prevents safe retention, the scan fails without replacing the previous report and the log explains that the ignore rules or duplicate references need review.

An **Enum error** indicates a missing IoT reference in an enum member under `enum.rooms.*` or `enum.functions.*`. Refcheck checks these members when `native.amazonAlexaV3` is enabled and `detectionMethod` is not `devices`. It can remove that exact member after confirmation and then starts a new scan.

## Repairing and deleting aliases

An alias finding can be repaired through the object picker; Refcheck starts a new scan after the target is changed. Eligible `alias.0.*` objects can be deleted individually or in batches of up to 25 after review and confirmation. Before deleting each alias, Refcheck checks incoming references again and stops if the assessed references have changed; prepare and review the deletion again in that case. This repeated check can make large batches take longer. Reference coverage remains partial and can change between the check and deletion. Deletion removes only the alias object, never its target, and creates a JSON backup first.

Backups are stored in the instance data directory; at most 32 are retained and they are not removed automatically. Download and review a backup before restoring it: importing an object with an existing ID may overwrite that object. On Windows, backup access is restricted to the account running the adapter, and deletion fails if this protection cannot be verified.

## Public states

Paths are relative to `refcheck.<n>`. Output states are acknowledged.

| State      | Type    | Meaning                                                                                                  |
| ---------- | ------- | -------------------------------------------------------------------------------------------------------- |
| `scan`     | boolean | Write `true` with `ack: false` to request a scan. Refcheck acknowledges by resetting it to `false`.      |
| `status`   | string  | `idle`, `running`, `complete`, `partial`, `not-installed`, `skipped`, or `error`.                        |
| `lastScan` | number  | Time of the last saved scan in Unix milliseconds, or `0` before the first scan.                          |
| `findings` | number  | Non-ignored, non-stale issue findings on active configurations.                                           |
| `hints`    | number  | Non-ignored, non-stale dynamic or unresolved findings on active configurations.                           |

Requests written to `refcheck.<n>.scan` are also controlled by that state's ioBroker ACL.

## Privacy

Scanning and object lookup stay inside ioBroker. Refcheck does not transmit configuration data externally and does not store raw configuration dumps or script bodies in reports. Finding IDs and locations may reveal details about your installation; share JSON exports only with intended recipients.

<a href="https://www.paypal.com/donate/?hosted_button_id=3RJQGSJNRSHUJ">
  <img src=".github/Donate_eng.png" alt="Donate with PayPal" width="220">
</a>

## Dependency update review

Dependabot npm updates wait at least seven days before normal version-update PRs are opened. Major Node type updates are blocked. To opt in to an automated merge after review, approve the exact commit, apply the `dependabot-automerge` label, and run or rerun **Test and Release**. The workflow only merges successful npm Dependabot PRs targeting `main` that change only the manifest or lockfile. Actions updates always require a manual merge.

## Changelog
### **WORK IN PROGRESS**

- (Voodoo2man) Corrected JavaScript reference checks and improved scan result reliability, accessibility, and alias deletion safety.

### 0.0.7 (2026-12-14)

- (Voodoo2man) Fixed scan coverage so uninstalled adapters no longer made reference issue scans appear partial, recorded partial coverage reasons and intentional exclusions in scan history, and improved scan failure diagnostics.

### 0.0.6 (2026-12-07)

- (@Voodoo2man) Resolve Windows backup tools from the operating system’s system directory without reading process environment variables.
- (@Voodoo2man) Aligned Dependabot, Node.js 22 typings, and editor schemas with the repository checker; archived the oldest changelog entry.

### 0.0.5 (2026-12-06)

- (@Voodoo2man) Renamed the Admin tab to Refcheck – Reference Check.
- (@Voodoo2man) Removed nine unused dashboard translation keys across all supported languages.
- (@Voodoo2man) Added Dependabot for npm and GitHub Actions, and JSON schema validation in VS Code.

### 0.0.4 (2026-12-06)

- (@Voodoo2man) Added all supported adapters to the global reference search filter and made unexpected dashboard action errors visible.
- (@Voodoo2man) Removed obsolete alias deletion code; verified backups and confirmation remain mandatory.
- (@Voodoo2man) Corrected the Russian wording for the custom data point limit.

### 0.0.3 (2026-12-06)

- (Voodoo2man) Renamed the Admin navigation entry to **Reference Check**.
- (Voodoo2man) Detected missing data points in Eventlist history and iQontrol views and exact ID selectors, and merged duplicate Aura read/write findings, including in saved reports.
- (Voodoo2man) Expanded custom data point checks to 100,000 states per family, loaded result and reference pages on demand, and marked unmatched targets as unknown when coverage was incomplete.
- (Voodoo2man) Added instance and JavaScript scan-scope selection with per-script exceptions. Separated intentional exclusions from failures and reported partial JavaScript coverage above 100,000 scripts.
- (Voodoo2man) Simplified alias selection and deletion review, and made backup feedback and UTC filenames clearer.
- (Voodoo2man) Improved finding details with scene paths, clearer Text2Command rule and global locations, and context-specific actions. Fixed links to Text2Command, vis-2, and Aura.
- (Voodoo2man) Improved startup and Windows backup diagnostics and localized the Admin tab name.
- (Voodoo2man) Aligned the instance selector toward the right side of the dashboard header.
- (Voodoo2man) Marked uninstalled source adapters as skipped instead of failed.
- (Voodoo2man) Preserved verified backups during alias deletion, clarified the Admin tab for multiple instances, and completed translations for all public states.

[Older releases](CHANGELOG_OLD.md)

## License

MIT. See [LICENSE](LICENSE).

Copyright (c) 2026 Voodoo2man <Voodoo2man@outlook.de>
