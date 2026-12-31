# Conformance fixture library (#27)

Engine-independent fixtures locked to the v1 pack format, adapter protocol and
`ref-eval.cjs` reference semantics. Everything here is derived from upstream JS
truth or pack data; nothing in `spec/generated/*.ccpack` is copied wholesale
(the only `.ccpack` in this directory is the tiny synthetic `event-props.ccpack`
used to exercise event-slot chains and the two prop contracts).

## Files

| File | Purpose |
|---|---|
| `all-skins.suite.json` | Suite schema v1: 96 L1 vectors + 1,641 L2 golden entries (1,620 classic + 8 rest + 6 push + 7 capability entries). `packPath` points at `../../generated/all-skins.ccpack`. |
| `event-props.ccpack` | 6-clip synthetic pack: contracts `clip.ball`/`clip.ballFlip` plus event slots `event.preferred` / `event.fallback` / `event.none` / `event.empty`. |
| `images/*.rgba.gz` | 600×600 **premultiplied RGBA8** golden pixels, gzip-compressed (raw = 1,440,000 B each). `imageSha256` is over decompressed raw bytes. |
| `fixture-manifest.json` | Generator version/upstream commit/source pack SHA-256, per-category coverage maps, golden hashes and compressed sizes. |
| `generate-l2.log` | Last L2 generation log (not referenced by tests). |

Regenerate with `node spec/tools/make-conformance-fixtures.cjs` (`--l1-only` is
fast; full L2 rendering takes several minutes). Validate without an engine via
`node spec/tools/validate-conformance-fixtures.cjs` (add `--full` to gunzip +
SHA-256 every golden).

## L1 vector semantics

- **Request**: `skinKey`, `clipId` (contract id such as `clip.idle` / `nk.pushWalk`;
  exact pack clip id is also accepted), `yawIndex`, `direction`, `frame`.
  `direction` is the number of sampled yaw directions in the clip (16 for
  walk/run/idle/stretch/nk gait clips, 8 for paw gestures, 1 for rest clips);
  absolute frame = `yawIndex * (frameCount / direction) + frame`. Vectors with
  `request.packPath` use that pack instead of the suite default.
- **Result**: `skinKey`, `clipId`, `yawIndex`, `direction`, `frame`, `pose`
  (70 float32 channels decoded from the pack frame), `skeleton` (world-space
  points from upstream `CatRig.solve`, with stored rest tail curves overriding
  `tail0/tail3/tail6/tail12`), `geometry` (`width/height/anchor/scale/
  elevationDeg/frame.{board,height,fold}`), `drawCommands`, optional
  `hookOutputs` (per hook name, numeric `OUTPUT` values) and optional
  `selectedSlot`.
- **Hook command stream**: hooks run in manifest order (canonical kind order:
  face, faceUnder, ears, skull, paint, pose, lumps, tailPaint, tailShape,
  tailRadius). `DRAW` sub-ops emit `{op, ...}` commands in call order with
  1e-3 float tolerance; colors are `#RRGGBBAA`. `CALL_CAP` with an active
  capability emits `{op:'capability', capability:id}`; when the capability is
  absent/disabled the command is omitted, `skippedCapabilities` lists the id
  and `warnings` contains `{code:'capability_skipped', capability:id}`.
- **Geometry bridges** locked by these vectors: `g.project(v) = (x,
  z*sin22° - y*cos22°, depth=z*cos22° + y*sin22°)` (third vector component is
  `depth`); `g.smooth(a,b,x)` is clamped smoothstep; `g.depthAt(...) = 0` in
  v1; `g.back()` is normalized `tail0 - chest`; `g.spine(t)` returns spine,
  `g.hp(x,y,z)` offsets the head point. Missing coat palette fields fall back
  to pink `#F2A79B`, light/cream `#FFF3DC`, back `#C4A486`, tip `#927460`,
  nose `#17100D`, stripe `#00000000`, ear `#56331E`.
- **Event slot chain**: candidates are scanned in record order; a candidate is
  eligible iff `candidate.role === slot.role` and its clip exists on the
  selected skin. First eligible wins (`selectedSlot = {slot, role, clipId,
  candidateIndex, priority}`); otherwise `selectedSlot = null` (natural skip).
  `event.preferred` → `black.clip.pawLeft`; `event.fallback` skips a wrong-role
  candidate and selects `black.clip.meow`; `event.none` / `event.empty` → null.

## L2 golden coverage

- **Classic (1,620)**: 15 skins × 108 samples. Per skin: walk/run/idle/stretch
  at 4 yaws × 3 frames (48), pawLeft/Right/Both at 4 yaws × 3 frames (36),
  sit/lieDown/sleep/wake/roll/spinFall/purr360/meow at 3 frames (24). Rendered
  from upstream JS `CatRig.draw` truth at the historical golden convention
  (600×600, scale 2×, transparent background, premultiplied RGB).
- **New rest cycles (8)**: silver/devon/longhair/black/orange rest clips from
  the pack frame poses (the #26 dedicated rest pool).
- **Push gait (6)**: `nk.pushWalk`/`nk.pushRun`/`nk.pushSlowWalk` at boundary
  and common yaws.
- **Capability representative entries (7)**: one per registered capability,
  reusing the matching classic idle frame image without duplicating bytes:
  calico (coat-calico), panda (coat-mask), retriever (fur-shade), silver
  (leg-shade, tail-material), longhair (ear-lining), dog (canine vector paint).
- Thresholds live in the suite (`avgMae ≤ 1.5`, `avgPsnr ≥ 34`,
  `worstMae ≤ 3.0`) and are measured on the union of non-zero-alpha pixels,
  matching `comparePremulRgba` and the historical golden regression metric.
