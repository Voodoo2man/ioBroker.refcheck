# Older changelog

### 0.0.1 (2026-12-01)

- (Voodoo2man) Initial Version
## 0.0.3 (2026-12-06)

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

## 0.0.2 (2026-12-05)

- (Voodoo2man) Expanded reference checks to additional adapters, custom data points, and larger inventories; incomplete coverage is reported.
- (Voodoo2man) Added global Reference search and the Dependency Explorer, with support for IDs containing spaces or parentheses.
- (Voodoo2man) Added history comparisons for scans with sufficiently complete and comparable coverage.
- (Voodoo2man) Improved dashboard status, navigation, responsive layouts, and finding details; instances are selected automatically and results load as needed.
- (Voodoo2man) Restricted dashboard actions to `system.user.admin` or administrator-group members; alias deletion rejected disabled or deleted objects while retaining verified backups.
- (Voodoo2man) Secured Windows batch alias backups and made their final move write-through.
- (Voodoo2man) Removed custom profile import support.
