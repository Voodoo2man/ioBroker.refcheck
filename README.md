# ioBroker.refcheck

Refcheck scans stored ioBroker configurations for references to missing or incompatible objects. It reports the target, where it was used, and the check that found it. The automation does not need to run. Refcheck does not repair or modify the configurations it scans.

## Requirements and local installation

- Node.js **22.19.0** or later, js-controller **7.2.5** or later, and Admin **8.3.15** or later.
- Enable authentication in an Admin instance and sign in as `admin` or a member of the administrator group to use the dashboard. An unauthenticated Admin connection cannot read scan details or manage profiles. The public scan state is governed by its own ioBroker state ACL.
- This version is not published. Build a local package with `npm ci`, `npm run build`, and `npm pack`. On a test ioBroker host, run `iobroker url /absolute/path/to/iobroker.refcheck-0.0.1.tgz`, then add an instance in Admin. Direct installation from a Git checkout is not supported.

Open **Refcheck** in the left navigation, select an instance, and choose **Start scan**. In the instance settings, set **Scan interval (minutes)** to a positive value to run additional periodic scans; `0` disables the schedule. Concurrent start requests refer to the same scan rather than starting duplicate work.

## What is checked

| Source | Reference checks |
| --- | --- |
| JavaScript, TypeScript and Blockly | Supported State/Object API calls and subscriptions, including disabled scripts and literal IDs in Blockly-generated `concat` subscription lists. Blockly line numbers refer to generated JavaScript. |
| vis-2 | Stored projects, verified widget fields, and simple read bindings. |
| text2command | State arguments of known command templates and the optional external processor. |
| Matter | Local device/bridge object links and configured State overrides. |
| iot | Independently stored local service links. A deleted object cannot be recovered from a smart name stored on that object. |
| Yahka | Stored State bindings and a setup hint for a Switch without an active data point binding. |
| Alexa2 | Multiroom device links. A serial without independent evidence of a local projection is a hint, not a missing-device error. |
| ECharts | Preset line, marking and tick State IDs, history instances in historical modes, and ECharts preset links from vis-2. |
| Aliases | State targets, including separate read and write targets. An alias with no configured target is reported separately from a target pointing to a missing object. Alias-to-Alias links are invalid on the supported controller baseline. |

See the [source matrix](docs/sources.md) for upstream revisions, storage locations, and coverage limits. An object counts as present even if its state value is missing, `null`, `false`, or `0`. Dynamic references are hints, not missing objects. Inspect coverage before drawing conclusions from an empty finding list: an unavailable or partially checked source cannot prove it has no problems. Old findings retained from an incomplete scan are marked stale, and a failed scan does not replace the previous report.

The dashboard provides the source overview, searchable and filterable findings sorted by adapter, with exact locations, recent scan history, and profile management. Each finding shows its source and instance separately from the target and the location where it was used. JSON export includes finding metadata, not the input configurations. Ignoring a finding keeps it available under the **Ignored** filter without changing the referenced data.

## Public states

All paths are relative to `refcheck.<n>`. Output states are acknowledged.

| State | Type | Meaning |
| --- | --- | --- |
| `scan` | boolean | Write `true` with `ack: false` to request a scan. The adapter acknowledges by resetting it to `false`. |
| `status` | string | `idle`, `running`, `complete`, `partial`, `not-installed`, `skipped`, or `error`. |
| `lastScan` | number | Time of the last saved scan (Unix milliseconds), or `0` before the first. |
| `findings` | number | Non-ignored issue findings on active configurations; stale issues remain counted until verified again. |
| `hints` | number | Non-ignored dynamic or unresolved findings on active configurations. |

## JSON check profiles

A profile declares where to read data and which fields are local object references. It cannot run scripts or call a URL. For a manually supplied profile, use **Profiles → Import profile**, then enable it and start a scan. The adapter `samplelamp` below is illustrative; if it is not installed, Refcheck reports the profile's source as not installed. With a `samplelamp.0` configuration containing `native.primaryState`, that field is checked without changing Refcheck's code.

### Automatically supporting an adapter

An adapter developer can bundle this declarative profile in the adapter package at `admin/refcheck-profile.json`. Refcheck discovers that file from installed adapter packages when scanning, validates it against the [profile schema](profiles/profile.schema.json), and enables it automatically—users do not need to import or activate it. Set `adapter` to the exact adapter name and give `id` a globally unique value. Include the JSON file in the published adapter package. Existing built-in checks and manually imported profiles remain available; an already saved manual profile with the same ID takes precedence. Duplicate IDs from installed adapters are reported as incomplete source coverage. Invalid manifests are reported as incomplete source coverage; Refcheck never executes adapter-supplied code.

```json
{
    "id": "sample-lamp-links",
    "version": 1,
    "adapter": "samplelamp",
    "collection": { "type": "instance-config" },
    "rules": [
        {
            "id": "primary-state",
            "path": ["primaryState"],
            "format": "id",
            "expected": ["state"],
            "usage": "read"
        },
        {
            "id": "additional-states",
            "path": ["additionalStates"],
            "format": "list",
            "expected": ["state"],
            "usage": "write",
            "when": { "path": ["enabled"], "op": "equals", "value": true }
        }
    ]
}
```

The [example file](profiles/example.json) can be imported as-is. The [profile schema](profiles/profile.schema.json) describes `instance-config`, typed `objects` in an instance prefix, explicitly named `states`, and JSON `files` in the source instance's ioBroker file namespace. Use segment arrays for field paths, `id`, `list`, or `csv` for the value format, and `exists` or `equals` for fixed conditions. Select only fields documented to contain local ioBroker IDs, never arbitrary text or private settings. Refcheck rejects duplicate profile IDs, protected fields and unsafe paths, and limits selector depth, collection sizes, files, and results. Profiles, ignore rules and scan reports are stored separately for each Refcheck instance.

## Development and privacy

Run `npm ci`, `npm run lint`, `npm run check`, `npm run build`, `npm test`, `npm run test:integration`, and `npm pack --dry-run`. The source tests use synthetic configuration snapshots and do not require cloud accounts. The [standalone preview](src-admin/preview.html) uses fixtures instead of a real Admin connection; build the dashboard before opening it.

Data collection and lookup stay inside ioBroker. Refcheck reads the source data needed for its checks and does not transmit it externally. Reports and logs do not contain config dumps, script bodies, conversion expressions, or credentials. Finding IDs and locations may reveal the structure of the installation; share exports only with intended recipients. Instance data is bounded and is not shared across Refcheck instances. Compact Mode is not enabled.

## License

MIT. See [LICENSE](LICENSE).

## Changelog

### **WORK IN PROGRESS**

- (Voodoo2man) Added reference scans for nine ioBroker sources, the Refcheck dashboard, and importable JSON check profiles.
- (Voodoo2man) Fixed missed Blockly subscription targets and reported aliases without a configured target.
- (Voodoo2man) Improved source checks across all nine built-in sources and added a hint for Yahka switches without a data point binding.
- (Voodoo2man) Made the source and instance visible in each finding row.
- (Voodoo2man) Automatically discovered and applied adapter-provided JSON check profiles.
