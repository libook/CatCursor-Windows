# Cross-stack adapter protocol (v1)

This document defines the process-level contract between a CatCursor animal pack
consumer and any implementation (C++, Rust, JS, …). A conformance runner invokes
an adapter as a child process and exchanges JSON over stdin/stdout, so no stack
needs to share source code or ABI with another stack.

The machine-readable companion schemas are:

- `schemas/adapter.schema.json` — adapter requests/responses
- `schemas/suite.schema.json` — conformance suite fixtures
- `schemas/report.schema.json` — runner JSON report
- `schemas/pack.schema.json` — `.ccpack` binary format (see `SPEC.md`)

## 1. Invocation

An adapter is an executable path (`.exe`, shell script, or a Node `.cjs/.js/.mjs`
script; the runner launches JS scripts with the current Node binary).

```text
<adapter> capabilities
<adapter> eval    < request.json   > response.json
<adapter> render  < request.json   > response.json
<adapter> bench   < request.json   > response.json
```

- `capabilities` takes no stdin and prints one JSON object.
- `eval`, `render` and `bench` take one UTF-8 JSON envelope on stdin and print
  one JSON object on stdout. Stderr is reserved for diagnostics and is truncated
  in failure reports.
- Exit codes for an adapter process:

| Code | Meaning | Runner handling |
|---:|---|---|
| `0` | Command handled (`ok:true`, or a valid structured `ok:false` response) | Parse response; `ok:false` fails the check |
| `1` | Command handled but failed (`ok:false` with error details) | Parse response and report structured failure |
| `2` | Usage/protocol error (invalid JSON, missing input) | Protocol error; check fails |
| `3` | Unsupported command or feature (`ok:false`, `errorCode:"unsupported"`) | Unsupported failure; check fails |

Commands that exit non-zero without a JSON object on stdout are reported as
process failures. `capabilities` must exit `0`.
- All numbers are IEEE-754 doubles in JSON. JSON must be emitted on one line or
  pretty-printed; the runner parses the whole stdout stream.

### Disabling capabilities for degrade tests

The runner may set the environment variable:

```text
CC_PROTOCOL_DISABLE_CAPABILITIES=cc.raster.coat-calico.v1,cc.raster.coat-mask.v1
```

An adapter MUST:

1. omit those capability ids from `capabilities`;
2. treat any request that uses a disabled/missing capability as a skipped
   optional effect: return `ok:true`, list the missing ids in
   `skippedCapabilities`, include a non-empty `warnings` array, and still produce
   a valid fallback result/render without crashing.

Adapters may additionally accept stack-specific flags, but the environment
variable is the portable test hook.

## 2. `capabilities`

Output object:

```json
{
  "protocolVersion": 1,
  "command": "capabilities",
  "engine": { "name": "catcursor-cpp", "version": "1.9.0", "stack": "cpp" },
  "environment": { "dpi": 96, "dpiScale": 1 },
  "formatVersion": { "major": 1, "minor": 0, "supportedMajors": [1] },
  "capabilities": ["cc.raster.coat-mask.v1"]
}
```

- `protocolVersion` MUST be `1`.
- `formatVersion.major` MUST be `1` for this spec generation; minor versions are
  backwards compatible.
- `environment` is optional; when present, `dpi` and `dpiScale` are copied into
  the conformance report (headless adapters may omit them or report null).
- `capabilities` MUST be an array of capability ids matching the syntax in
  `SPEC.md` (`cc.<namespace>.<name>.vN`). Unknown but syntactically valid ids
  are reported as declared; the validator only warns about them.
- The declared list is the engine's truthful claim. Only claimed capabilities
  must pass L2 golden gates; unclaimed capabilities must pass the missing-
  capability degrade check.

## 3. Shared request envelope

All data commands read:

```json
{
  "protocolVersion": 1,
  "command": "eval",
  "packPath": "/abs/path/to/animals.ccpack",
  "request": { },
  "outPath": "/abs/path/out.rgba"
}
```

- `packPath` is always provided for data commands (may be `null` only in a
  synthetic protocol test that does not touch a pack).
- `request` is command-specific (below).
- `outPath` is used by `render` only.

All data commands respond with:

```json
{
  "protocolVersion": 1,
  "command": "eval",
  "ok": true,
  "result": { },
  "skippedCapabilities": [],
  "warnings": []
}
```

`skippedCapabilities` and `warnings` are optional but recommended; the runner
accepts omitted arrays as empty. On failure an adapter should return
`ok:false`, `error:"message"` and exit `0` when the failure is an application
error (missing file, invalid clip) so the runner can report it as a structured
failure.

## 4. `eval` — pure evaluation (L1)

Request fields (the runner sends a vector request; `packPath` is resolved from
the envelope/CLI):

```json
{
  "skinKey": "black",
  "clipId": "clip.idle",
  "yawIndex": 0,
  "direction": 1,
  "frame": 3,
  "width": 600,
  "height": 600,
  "useCapabilities": ["cc.raster.coat-mask.v1"]
}
```

`eval` MUST NOT touch GPU/window/clipboard state. It evaluates one sample and
returns a canonical `result` object whose recognized fields are:

| Field | Type | Comparison |
|---|---|---|
| `skinKey`, `clipId`, `yawIndex`, `direction`, `frame` | string/number | exact |
| `pose` | 70-element number array | absolute tolerance `1e-4` |
| `skeleton` | object of named points/arrays | numeric tolerance `1e-4`, strings/bools exact |
| `geometry` | object | numeric tolerance `1e-4`, strings/bools exact |
| `drawCommands` | array of command objects | see below |
| `selectedSlot` | object/string or null | exact |
| `skippedCapabilities` (top-level) | string array | set/exact in degrade checks |

v1 conformance fixtures additionally lock the following request/result details
(see `spec/fixtures/conformance/README.md`):

- `direction` is the number of sampled yaw directions in the clip and must
  divide the clip's frame count; the absolute frame addressed is
  `yawIndex * (frameCount / direction) + frame`.
- Colors in `drawCommands` are uppercase `#RRGGBBAA`; `CALL_CAP` emits
  `{ "op": "capability", "capability": "<id>" }` when active and is omitted
  with a `capability_skipped` warning when unavailable.
- Optional `hookOutputs` is an object keyed by hook program name containing the
  hook's numeric `OUTPUT` map (tolerance `1e-4`).
- Optional request `eventSlot` selects a slot from `EVENT_SLOTS`; the result's
  `selectedSlot` is `{ slot, role, clipId, candidateIndex, priority }` for the
  first candidate whose role equals the slot role and whose clip exists on the
  skin, or `null` when no candidate applies (natural skip).

### Draw command comparison

Commands are ordered; op order and list length are exact. Each command is an
object with `op` (string) plus named fields. Fields whose values are exact
integers, indices, ids or colors use these names and are compared exactly:

```text
op, color, fill, stroke, id, index, part, slot, kind, role,
clipId, skinKey, side, capability, command, protocolVersion,
skippedCapability, warningCode
```

Every other numeric field (or numeric element inside an array field) is a
floating-point argument with absolute tolerance `1e-3`. Strings/booleans in
other fields are exact.

A minimal command stream example:

```json
[
  { "op": "set_fill", "color": "#ff8800ff" },
  { "op": "fill_rect", "x": 100, "y": 120, "width": 40, "height": 60 },
  { "op": "draw_capability", "id": "cc.raster.coat-mask.v1", "args": [1.25, 2.5] }
]
```

## 5. `render` — raster output (L2)

The runner accepts golden `image` files as raw premultiplied RGBA8 (`.rgba`) or
gzip-compressed raw bytes (`.rgba.gz`); compressed fixtures also carry
`imageSha256` (over decompressed raw bytes) and `imageBytes` (`600*600*4`), which
the runner verifies before pixel comparison.

Request fields add `width`/`height` (default 600) and `useCapabilities`.
The adapter writes **raw premultiplied RGBA8** bytes to `outPath`:

- byte order `R, G, B, A`;
- `width * height * 4` bytes, no header;
- RGB are already multiplied by alpha/255 (premultiplied);
- fully transparent pixels are `0,0,0,0`;
- no PNG decoding is required by the runner; PNG conversion is an adapter/
  tooling concern.

Response `result`:

```json
{
  "width": 600,
  "height": 600,
  "format": "rgba8-premul",
  "bytes": 1440000,
  "sha256": "…hex of the raw file…"
}
```

L2 comparison uses the same metric shape as the historical
`tools/rig/golden_regress.cjs`:

- union = pixels where either image has `alpha > 0`;
- per-channel absolute differences on the 4 premultiplied channels;
- `mae = sum(absDiff) / (union * 4)`;
- `rmse = sqrt(sum(diff^2) / (union * 4))`;
- `psnr = diffSum === 0 ? 99 : 20 * log10(255 / rmse)`;
- gates across all rendered samples: `avgMAE <= 1.5`, `avgPSNR >= 34 dB`,
  `worstMAE <= 3.0` (per-image MAE maximum). Thresholds can be overridden in a
  suite via `l2.thresholds`, but release gates use these defaults.

## 6. `bench` — benchmark workload

Request includes `packPath` and optional `workloads` (names or objects with
`name`, `iterations`). Response `result` is a JSON object conforming to
`schemas/bench.schema.json`: an `engine` object, `packBytes`, a `workloads`
array, and a `summary` object. The runner records it verbatim under
`stages.bench.result`; optional suite thresholds are simple numeric upper bounds
on paths in `result` (e.g. `{"summary.singleFrameMsP95": 4}`), except paths
containing `psnr` which are lower bounds.

## 7. Conformance runner

```text
node spec/tools/conformance-runner.cjs --adapter <path> [--suite <suite.json>]
  [--pack <pack.ccpack>] [--mode pr|release|all]
  [--stages l0,l1,l2,bench,size] [--disable-capabilities id,id]
  [--out report.json] [--markdown report.md]
```

Modes:

- `pr`: L0 validator + L1 vectors + size budget.
- `release`: L0 skipped, L2 goldens + bench + size budget.
- `all`: all stages.

`--stages` overrides the mode's stage selection so a single stage (for example
`--stages l1` for capability grading or `--stages bench` for a night run) can be
executed independently. Capability grading is applied to whichever L1/L2 tests
carry `requires`.

The runner only invokes adapters and the validator through process boundaries.
It never imports an engine implementation. Exit code `0` means every enabled
stage passed (capability-skipped tests with successful degrade handling are
reported as `skipped`, not failures); `1` means at least one failure; `2` means
usage/I/O/protocol bootstrap error.

### Capability grading

For each L1 vector or L2 golden with `requires: [capId, …]`:

- all required ids declared → run normally and compare;
- any required id not declared → run the request anyway and require:
  - exit `0`, `ok:true`, no crash;
  - every missing id appears in `skippedCapabilities`;
  - `warnings` is non-empty;
  - for `render`, a correctly sized raw file is still produced;
  - if `expectedWhenMissing` is given on an L1 vector, compare it too.
  - Result status is `skipped` with `degradeOk:true`, and the capability
    summary records `degradedPass`. A crash or missing warning marks the test
    `fail` and records `degradedFail`.

The report includes per-capability `declared`, `pass`, `fail`, `skipped`,
`degradedPass`, `degradedFail` counters.

## 8. Suite file

See `schemas/suite.schema.json` and `spec/fixtures/conformance/selftest.suite.json`.
Relative paths are resolved against the suite file's directory.

## 9. Size measurement

`spec/tools/measure-size.cjs` (and the runner's size stage) reports JSON
conforming to `schemas/size.schema.json`:

- pack raw bytes + zlib level-9 raw deflate bytes;
- release zip bytes (target/hard/absolute limits);
- engine core binary bytes and source lines;
- optional capability binary bytes and source lines.

Budgets are defined in `spec/tools/lib/size.cjs` and documented in `SPEC.md`.
