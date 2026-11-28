# Design Packaging Studio: build plan

Status: plan approved 23 Nov 2026. **v1.0.0 (24 Nov 2026): all milestones M0–M6 are built.** **v1.1.0: assemblies, multi-select delete, several files at once with faster STEP reading, bodies that follow imported shapes, a design review, and the Apple-style look with matched light and dark themes.** **v1.2.0: a click picks one part even inside an assembly, and it moves on its own; much faster import and body building on large STEP files.** **v1.3.0 (25 Nov 2026): clearance between chosen parts: a custom gap, or parts that may touch.** 162 browser checks in 14 suites and 89 checks under Node pass. See "Progress" under section 7 and the user guide in `GUIDE.md`.
Date: 23 Nov 2026
Location: `Trolley/outputs/design-packaging-studio/` (its own folder)
Replaces: the ADUX Sizing Studio as a general-purpose tool. The ADUX Studio and its 12 configurations are left as they are.

## 1. Purpose

The Studio is a fast, browser-based tool for industrial and mechanical designers who need to answer three questions early in a project:

1. **What size does this need to be?** Report the X/Y/Z dimensions and volume of the outer body around a set of components.
2. **Does it fit?** Check every component against the body's inner wall clearance, its neighbours and any keep-out zones.
3. **Which arrangement is best?** Compare several arrangements (variants) side by side.

It is a packaging and fit tool, not a CAD replacement. Designers rough out the volume here, then export a STEP assembly and carry on in their own CAD tool.

## 2. Decisions already made

| Topic | Decision |
|---|---|
| Export | **STEP assembly** (real solids, with names and colors) plus **STL, 3MF and GLB** |
| Delivery | **One offline HTML file**: no install, no network, same model as today's Studio |
| ADUX content | **Start clean.** The ADUX Sizing Studio stays untouched. ADUX parts can be brought in later as STEP files. |
| Geometry engine | OpenCascade (through `replicad`) in a Web Worker for exact solids, STEP import/export and exact distances. three.js for display. |
| Up axis | **Z-up**: X = width, Y = depth (front faces −Y), Z = height |
| Defaults | **Wall thickness 3.0 mm, clearance 3.0 mm**; both editable per project |
| Theme | **Light** |
| Name | **Design Packaging Studio**, with neutral branding |

## 3. Core concepts

```
Project
 ├─ Settings: units (mm/in), up axis, default wall, default clearance, snap
 ├─ Library: imported source files (STEP/STL), stored once, reused by many parts
 └─ Variants (configurations): "A – stacked", "B – side-by-side", …
     └─ Parts
         ├─ role: Component | Body (outer volume)
         ├─ source: Primitive(type, params) | Imported(fileRef, sub-part)
         ├─ name, color, visible, locked
         ├─ transform: position (mm), rotation (deg, XYZ)
         ├─ keep-out (optional)
         └─ clearance override (optional)
```

- **Component**: anything that sits inside, such as a PCB, battery, display, or a placeholder block.
- **Body**: the outer volume being sized. A variant usually has one body, but several are allowed (for example a main housing and a battery pod).
- **Any shape can play either role.** A generated cuboid can stand in for a battery, and an imported STEP file can be the enclosure.
- **Variant**: a complete arrangement. Duplicating a variant copies its parts and poses, while imported files stay shared in the library.

## 4. Features

### 4.1 Generated shapes (name them in place)

| Shape | Parameters |
|---|---|
| Cube | edge length |
| Cuboid | X, Y, Z; optional edge fillet radius |
| Sphere | diameter |
| Cylinder | diameter, height (added because it is common) |
| Cone / frustum | base diameter, top diameter (0 = point), height |
| L-shape | overall X, Y, Z, leg 1 thickness, leg 2 thickness, fillet |
| U-shape | overall X, Y, Z, side wall thickness, base thickness, fillet |

- Shapes are added from an **Add shape** menu or a shortcut, at the origin or snapped onto the selected face.
- Every shape gets an editable name. Double-click it in the parts list, or edit the Name field in the inspector. Names carry through to the STEP export.
- Parameters update the viewport live as you type or drag a slider.

### 4.2 Importing your own shapes

- **STEP/STP**: exact solids. Choose whether to import as one part or as a sub-assembly that keeps the file's part names and colors.
- **STL** (binary or ASCII): STL has no units, so a prompt asks for mm, in or m, with mm as the default.
- Files can be dropped onto the viewport or chosen from **Import**.
- Placement options: keep the file's origin, center at the origin, or sit on the floor.
- An imported file can be marked as a **Body**, for example an existing enclosure design to check against.

### 4.3 Generating the outer body

There are two ways to size a body:

1. **Fit to contents (automatic)**: choose a shape, then choose which components it should enclose (all visible components by default). The Studio calculates:
   `inner size = component extents (including keep-outs) + 2 × clearance`
   `outer size = inner size + 2 × wall thickness`
   The body then follows the components as they move. For cuboid, cylinder, sphere and cone, fitting is exact against the shape's own form. For L and U shapes, fitting sets the overall box, and the leg thicknesses stay editable and are checked.
2. **Manual**: type the dimensions. The fit check then shows what violates them.

Body options:

- **Solid or hollow.** A hollow body has its wall thickness shelled inward.
- Edge fillet radius.
- Display transparency slider (default 25%).
- A **section plane** (X, Y or Z cut with a slider) to look inside.

### 4.4 Wall clearance and keep-out volumes

- **Nominal wall clearance**: a project default (3.0 mm) that every variant can override and every component can override individually. It is the minimum gap between a component (and its keep-out) and the body's inner surface.
- **Keep-out volume** per component, in two modes:
  - *Uniform*: one offset in mm all round.
  - *Per side*: separate +X, −X, +Y, −Y, +Z and −Z values, for things like connector access, airflow, a cable bend radius or a finger reach.
  - Shape: a **box** around the part's own bounds (the default; fast and exact), or **follow shape** (an offset of the primitive; imported parts use an offset convex hull).
- Keep-outs move and rotate with their part, appear as hatched translucent volumes, count in Fit to contents, and can optionally be exported.

### 4.5 Fit checks

| Check | Rule | Shown as |
|---|---|---|
| Component → body wall | gap ≥ clearance | green / amber (within 0.5 mm) / red |
| Component ↔ component | no overlap (optional minimum gap) | red overlap highlight |
| Keep-out intrusion | no other solid inside a keep-out | hatched red |
| Component outside body | fully contained | red badge |

- **Live check**: runs on display meshes with a spatial index (three-mesh-bvh) while dragging. Accuracy follows the tessellation (about 0.05 mm).
- **Exact check**: an OpenCascade solid-to-solid distance, run on demand and before every export. The report notes which method produced each number.
- The **Issues** list names each problem with its measured gap. Clicking an issue zooms to it and draws a leader line between the two closest points.

### 4.6 Key outputs: always visible

The **Dimensions card**, pinned in the viewport, shows:

- **Overall X / Y / Z** of the body's outer size. With no body, it shows the overall extent of the assembly.
- Inner X / Y / Z.
- Outer volume, inner volume, total component volume, and **packing ratio** (component volume ÷ inner volume).
- Minimum clearance found and the pass/fail count.

The selected part's own X/Y/Z, volume and position appear in the inspector. Units switch between mm and in. Figures can be copied as text or exported as CSV.

### 4.7 Configs (configurations)

Called *variants* until v1.6.0; the code and the `.dps` format still use `variants`.

- Configs appear as tabs: add, duplicate, rename, delete, reorder.
- A **Compare** view lists each config's X/Y/Z, volume, packing ratio, minimum clearance and issue count, and highlights the smallest passing config.

### 4.8 Viewing and editing controls

| Action | Mouse / trackpad | Keyboard |
|---|---|---|
| Orbit | left-drag on empty space, or middle-drag | arrow keys |
| Pan | right-drag, or Shift + drag | Shift + arrows |
| Zoom (toward cursor) | wheel, pinch | + / − |
| Standard views | View Cube: click a face, edge or corner | 1–7 (Front, Back, Left, Right, Top, Bottom, Iso) |
| Fit all / focus selected | double-click empty space / double-click part | F / Shift + F |
| Move / rotate | on-screen gizmo with snapping (0.1–10 mm, 5–90°) | W / E, then type values |
| Hide / show | eye icon on each row | H hide, Alt + H show all, I isolate |
| Undo / redo | toolbar | Ctrl/Cmd + Z, Shift + Ctrl/Cmd + Z |

Also included:

- Multi-select (Shift-click or box select), and group or lock parts.
- Perspective and orthographic toggle.
- Measure tool for point-to-point and face-to-face distances.
- Align tools: drop to floor, center in body, align faces.

### 4.9 Export and save

| Output | Contents |
|---|---|
| **STEP AP214** | Assembly with one named, colored solid per part, the body included, in mm. Option to include keep-outs as separate bodies (off by default). |
| **3MF** | Multi-object file with names and colors, ready for a slicer |
| **STL** | Merged into one file, or one file per part in a ZIP |
| **GLB** | Lightweight file for review in viewers |
| **Report** | CSV and JSON of dimensions, volumes and fit results per variant, plus a PNG snapshot |
| **Project file (`.dps`)** | ZIP of `project.json` plus the original imported files; reopens exactly |

Work also autosaves to the browser's local storage (IndexedDB), and a **Recent projects** list appears on the start screen.

## 5. User interface revamp

The layout follows modern CAD tools and uses a light theme.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ◆ Design Packaging Studio │ Project ▾ │ ↶ ↷ │ + Add shape ▾ │ Import │ Export ▾ │
├─────────────┬──────────────────────────────────────────────┬─────────────┤
│ PARTS       │                                    ┌───────┐ │ INSPECTOR   │
│ 🔍 filter   │   ┌───────────────────┐            │ VIEW  │ │ Name [....] │
│ ▾ Body      │   │ DIMENSIONS        │            │ CUBE  │ │ Role ◉ Comp │
│  👁 Housing │   │ X 164.0  Y 293.0  │            └───────┘ │ Shape params│
│ ▾ Components│   │ Z 83.5 mm         │                      │ Position XYZ│
│  👁 PCB A   │   │ Vol 3.98 L · 62%  │     3D viewport      │ Rotation XYZ│
│  👁 Battery │   │ Min gap 2.1 ✓     │                      │ Clearance   │
│  ⊘ Display  │   └───────────────────┘                      │ Keep-out    │
│             │                                              │ Color       │
│ ISSUES (2)  │  [Select][Move][Rotate][Measure][Section]    │             │
├─────────────┴──────────────────────────────────────────────┴─────────────┤
│ Variants: [A stacked] [B side-by-side] [+]   Compare │ mm │ snap 1 mm │ ✓ │
└──────────────────────────────────────────────────────────────────────────┘
```

Changes from the current Studio:

- **Hierarchy**: the long tiled part list becomes a compact parts tree with eye and lock icons, role groups and a filter.
- **Context**: per-part properties live in a right-hand inspector instead of toolbars across the top.
- **Viewport first**: the dimensions card and View Cube float over the viewport, and tools sit in a floating toolbar.
- **Status colors** mean only fit status (green, amber, red). Part colors are free for the designer.
- **Empty state**: a start screen offers New project, Open `.dps`, Import STEP/STL and recent projects.
- **Narrow screens**: the side panels collapse into drawers.

## 6. Architecture

| Layer | Choice | Why |
|---|---|---|
| Language / build | TypeScript, esbuild | esbuild is already in `tooling/` |
| UI | Preact with signals | Small (about 4 KB) and reactive enough for an inspector and parts tree |
| 3D display | three.js (current release), OrbitControls / TransformControls, custom View Cube | Already used by the current Studio |
| Live checks | three-mesh-bvh | Fast mesh distance and overlap queries while dragging |
| Exact solids | replicad 1.2.1 + replicad-opencascadejs (OpenCascade compiled to WebAssembly) in a Web Worker | STEP import/export with names and colors, booleans, shell, fillet, exact distance |
| Files | fflate (ZIP for `.dps` and 3MF), three STL / GLTF exporters, custom 3MF writer | All run offline |
| Storage | IndexedDB | Imported files are too large for localStorage |

**Two geometry paths:**

1. **Display path (main thread, instant)**: primitives are built directly as three.js meshes, so sliders and dragging feel immediate.
2. **Exact path (worker, debounced)**: the OpenCascade worker builds the real solid: profile and extrude for L and U shapes, a revolve for the cone, shelling for hollow bodies, and fillets. It handles STEP import and tessellation, exact distances and STEP export, then returns triangle meshes and numbers.

**Offline single file.** The OpenCascade WebAssembly binary is 22.5 MB. Gzipped it is 7.2 MB, and base64-encoded it is about 9.6 MB. It is embedded and decompressed at load with `DecompressionStream`, the same technique the current hub uses. The estimated total HTML size is **12–14 MB**, compared with 196 MB for today's Studio. OpenCascade starts lazily, on the first STEP import, exact check or export, so the app itself opens in under a second.

**Source layout** (new folder, built alongside the ADUX files rather than replacing them):

```
design-packaging-studio/
  PLAN.md, GUIDE.md
  src/
    app/          store and undo/redo, layout (push, fit), rules (clearance, keep-outs), enclosure
                  engine and its worker, stats, step.parts library, sample project
    ui/           Preact components: App (top bar, toolbar, DimCard, variants), PartsTree, Inspector,
                  Issues, Compare, ImportDialog, ExportDialog, Library
    viewport/     scene, controls, View Cube, gizmo, section, leader lines
    shapes/       primitive parameters and three.js builders
    checks/       live checks (analytic SDF and mesh), issue model
    cad/          OpenCascade workers: import (occt-import-js) and solids/STEP/exact check (replicad)
    io/           .dps, STEP/STL import, 3MF/STL/GLB/CSV/JSON export
  build/          build.mjs (inlines JS and the gz/base64 WASM)
  tests/          browser suites m0–m8 (Playwright), cad.node.ts (OpenCascade under Node),
                  enclosure.stress.ts
  dist/Design_Packaging_Studio.html
```

## 7. Milestones

Each milestone ends with a working HTML file you can open and try.

| # | Milestone | Done when |
|---|---|---|
| **M0** | Shell and design system | New layout, light and dark themes, viewport with orbit/pan/zoom, View Cube, standard views, fit all, and hide/show/isolate from the parts tree |
| **M1** | Generated shapes | All 7 shapes can be added, renamed and edited; move/rotate with gizmo, snapping and numeric fields; undo/redo; save and open `.dps`; autosave |
| **M2** | Import | STEP (single part or sub-assembly) and STL with a units prompt; drag and drop; placement options; large-file progress and cancel |
| **M3** | Body, clearance and keep-out | Fit to contents and manual sizing; solid or hollow, wall and fillet; clearance at project, variant and part level; keep-outs in both modes; live checks, Issues list and Dimensions card |
| **M4** | Variants | Tabs, duplicate, Compare table |
| **M5** | Export | STEP assembly, 3MF, STL, GLB, CSV/JSON report, PNG; exact check before export |
| **M6** | Hardening | Performance budget, accessibility pass, narrow layout, full test suite, user guide |

Suggested review points: after **M1** (look and feel) and after **M3** (core sizing workflow).

### Progress

**M0 is done (v0.1.0, 23 Nov 2026).** The output is `dist/Design_Packaging_Studio.html` (about 0.6 MB, offline). Results from 23 browser checks with real mouse and keyboard input are in `tests/output/RESULTS.json`, with screenshots alongside.

Brought forward from M1, because the controls needed something to work on:

- All 7 generated shapes, each with editable dimensions. Number fields accept sums such as `120-2*3`.
- Rename in place, from the parts list or the inspector.
- Component or Body role. Bodies are shown see-through.
- Numeric position and rotation, and Drop to floor.
- Undo and redo.
- Autosave in the browser.
- Basic variant tabs: duplicate, rename, delete.

**v0.2.0, 23 Nov 2026: on-screen handles, push, and fitted bodies** (13 new browser checks plus the 23 from M0, all passing). These were requested ahead of the M3 plan.

- **Combined handle at the part's centre.** Clicking a component shows three arrows (move along X, Y or Z), three squares (move in a plane), a centre dot (move in the screen plane) and three rings (rotate about X, Y or Z), all at once.
  - A readout beside the handle shows live X/Y/Z and Rx/Ry/Rz, plus the change since the drag started.
  - The selected part's outline shows through anything in front of it.
  - Snapping defaults to 1 mm and 15°. Holding Ctrl/Cmd moves freely, and Esc cancels the drag.
- **Push with 3 mm clearance.** Moving, rotating or resizing a component pushes its neighbours until every affected pair is at least the project clearance apart.
  - Parts in front of a moving part are carried along its direction of travel, and chains push in order. Anything else takes the shortest way out, never back toward the pusher, and avoids going below the floor.
  - Holding Alt (or turning off Push in the toolbar) moves without pushing.
  - A 6,000-edit randomized stress test on the sample left no clearance conflicts.
- **Fitted bodies.** A cuboid, cube, cylinder or sphere body can be set to Fit, Grow only or Off.
  - Fit wraps all components, hidden ones included, with clearance plus wall on each side.
  - The body updates live during a drag. One undo step reverts the move, the pushes and the body change together.
- **Clearance check.** Pairs under the clearance are flagged in the parts list, the 3D view, the inspector and the dimensions card.

Pushes and clearance use each part's world-aligned bounding box. That is exact for box-like shapes and slightly conservative for rotated round shapes. An exact solid-to-solid check is still planned for M3.

**v0.3.0, 23 Nov 2026: exact values after a drag, and bodies that keep up** (14 new browser checks, 50 in total, all passing).

- **Sessions saved before v0.2 now load with the body fitted.** In those sessions the body had no fit mode, so it was treated as sized by hand and never grew. Bodies without a fit mode are now switched to Fit when they load, if the shape can fit.
- **Warning when parts stick out of a hand-sized body.** The dimensions card and the body's inspector say how many components are outside the inner cavity (the body minus the wall). One click switches the body to Fit. The parts that stick out are outlined in amber.
- **Dimension guide while moving or rotating.**
  - A move shows a dashed outline of where the part started and a coloured leg for each axis it can move along, with the distance on each leg.
  - A rotation shows a shaded sector from the grab point through the angle, labelled with the angle.
  - Labels stay outside the handle's rings and don't cover the readout or each other.
- **Typed values.** When the drag ends, its distance or angle field is focused with the value selected.
  - Typing a number and pressing Enter sets that exact distance or angle from where the part started. Pushes and body fitting are worked out again.
  - The typed value replaces the drag in the undo history, so one undo still goes back to before the drag.
  - Plane moves have two fields (Tab between them), and sums like `10+5` work. ↑/↓ step by 1 mm or 1° (Shift ×10, Alt ×0.1).
  - Clicking a handle without dragging opens the same field, so a part can be moved an exact distance without dragging at all.
  - Leaving the fields without Enter discards the typed value. A letter key leaves the field and runs its shortcut. Esc closes the fields, and a second Esc clears the selection.

**v0.4.0, 23 Nov 2026: organic body options and the step.parts library** (17 new browser checks, 67 in total, all passing).

- **Three body options side by side: Box, Organic and Pebble.** The sample starts with all three, showing the organic one. *Add shape › Body options* makes them for any project, and an existing fitted box body becomes the Box option.
  - **Organic** follows each component at clearance + wall (6 mm by default) and blends between neighbours. Its *Blend* setting (0–60 mm) fills the gaps with smoother bridges.
  - **Pebble** is a smooth, rounded form around everything. Its *Softness* setting (0–100 %) makes it rounder and simpler.
  - A **Body type** switch at the top of the view (Box | Organic | Pebble) shows each option's volume and change against the box; the tooltip gives the outer size. Clicking a type shows it alone and selects it, the eye shows it alongside the others, and **Keep** deletes the others in one undo step.
  - The switch stays after Keep. Clicking another type builds the options again around the kept body and shows that type.
  - The inspector of a fitted or option body has the same Box / Organic / Pebble switch, and the parts list tags option bodies.
- **How the surfaces are built** (`src/app/enclosure.ts`):
  1. Each component becomes a signed distance function.
  2. Slices of the region within clearance + wall are traced at a stack of heights.
  3. Each slice becomes a ring of control points of one cubic B-spline surface (periodic around, clamped bottom to top), with flat caps or a smooth apex.
  4. The surface is pushed out until every sampled point is at least clearance + wall from the parts.
  - Every result is checked: the minimum gap, and ray-parity containment along X, Y and Z of points just inside every part. If a tight organic form fails (parts overlapping at odd angles can make the loft fold), it is rebuilt more loosely, and as a last resort as a pebble form. The inspector says when this happened.
  - The pole net is kept with each result, so the surface can be written to STEP as a true B-spline later (Export milestone).
  - Measured on 4 edge cases plus 24 random overlapping and rotated layouts, run with 4 seeds and several blend and softness values: no failures. Full quality takes about 150 ms for organic and 40 ms for pebble.
- **Live while dragging.** Surfaces are built in a web worker, so dragging stays smooth. Drafts (about 10–50 ms) are built while a part moves, and full quality once it is released. Hidden options catch up after the drag.
- **Parts library** (*Import › Parts library*): search [step.parts](https://github.com/earthtojake/step.parts) (about 16,800 parts, MIT).
  - Category filters, thumbnails and paging.
  - Picking a part shows a spinning 3D preview in its own colours, and its real size in mm.
  - **Add to project** places it 3 mm clear of the other parts as an *Imported part*. It keeps the STEP link, the part page and the hash, so the exact geometry can be fetched for export later.
  - Downloaded meshes are cached in the browser (IndexedDB), so projects with imported parts reopen offline.
  - Only the library needs a connection. Without one, it says so and offers to try again.
  - Imported parts use their bounding box for clearance, pushing and the generated bodies.

**v1.0.0, 24 Nov 2026: milestones M1–M6 complete** (110 browser checks in 9 suites and 12 OpenCascade checks under Node, all passing on build `0bb4a761c0fc`, 14.85 MiB).

*M1, finished: project files and selection*

- **`.dps` project files**: Ctrl/Cmd + S and Ctrl/Cmd + O.
  - A `.dps` is a ZIP of `project.json`, the view and any imported meshes, so it opens offline on another machine.
  - Recent projects are kept in the browser.
- **Lock**: L, or the padlock. A locked part is never moved or pushed.
- **Box select**: B. Dragging left to right picks parts wholly inside the box, right to left picks parts it touches, and Shift adds to the selection.
- **Group move and rotate**: the handle sits at the group's centre. Typed values work for groups, and one undo step reverts the whole group.

*M2: import*

- **STL** with a units choice: mm, in or m.
- **STEP**, read by occt-import-js in a worker:
  - as a sub-assembly (one part per solid, with the file's names and colours) or as one part
  - with progress and Cancel
- **Drag and drop** on the view.
- **Placement**: beside the others (clear by the clearance), keep the file origin, centre at the origin, or on the floor.
- Imported meshes are cached in IndexedDB.
- On STEP export, parts imported from STEP are written from their original solids. STL parts go out as faceted solids, and the export dialog says so.

*M3: body, clearance and keep-outs*

- **Clearance** at project, variant and part level. Between two parts the larger value applies.
- **Keep-outs**:
  - one value all round or one per side (in the part's frame)
  - box-shaped or following the part's shape
  - used by fitting, push and the checks, and optionally exported as separate bodies
- **Body options**:
  - which components a body encloses
  - solid or hollow (wall from the project)
  - exact fits for box, cylinder, sphere and cone bodies
- **Section** (X) on any axis with an offset, and body **opacity**.
- **Live checks** for each component: wall gap, outside the body, pair gap, overlap and keep-out intrusion. They show in the Issues panel, and clicking an issue draws a leader line between the closest points with the gap labelled.
- **Dimensions card**: outer and inner size, bounding box, volumes, packing ratio, closest wall, and the check and clearance results. Copy and CSV buttons.

*M4: variants*

- Reorder variants from the tabs or the Compare table.
- **Compare** shows every variant side by side: body type, outer and inner size, volume, packing, closest wall, issues and an editable clearance.

*M5: export*

- **STEP** (AP214 by default, or AP242): one named, coloured solid per part plus the body. Organic and pebble bodies are written as true `B_SPLINE_SURFACE_WITH_KNOTS`.
- **Other formats**: 3MF (one object per part), STL (merged or one file per part), GLB, a CSV/JSON report and a PNG snapshot. Several formats together download as one ZIP.
- **Exact check**: OpenCascade distance (`BRepExtrema_DistShapeShape` through replicad) on the real solids, worst gap first, also written into the JSON report. On the sample it takes about 1.4 s, plus about 0.2 s for OpenCascade to start.

*M6: hardening*

- **Start screen**: open, import, library, sample, the four basic shapes and recent projects.
- **Dark theme**, remembered between sessions.
- **Narrow screens**: at 900 px wide or less, the side panels become drawers.
- **Accessibility**:
  - Menus work from the keyboard: Enter, the arrow keys, Home/End, Esc, and Tab to leave.
  - Dialogs trap focus, close on Esc before anything behind them sees the key, and return focus where it was.
  - Every visible control has an accessible name, and a test checks this.
- **Licences**: About lists the open-source parts, and the OpenCascade LGPL text is embedded.
- **Speed**:
  - With 60 parts, live checks take about 1 ms.
  - A 12-step drag with push, fit and checks takes about 2 s in the software-rendered test browser, so it is far faster on a real GPU.
  - Shared overlay materials stop shader recompiles during drags.

**Decisions made while building**

- **Exact live checks where a formula exists.**
  - Cuboid (rounded or not), cube, cylinder, sphere and cone have analytic signed distance functions (SDFs).
  - A component against such a body is measured from its vertices to the body's SDF. Two such components are measured both ways, plus a triangle intersection test when their boxes overlap.
  - Organic bodies and imported meshes use vertex distances plus a triangle intersection test. Their issues are labelled "mesh, ±0.05 mm".
- **No BVH distance limit.** In three-mesh-bvh 0.9.1, `closestPointToGeometry` with a distance limit can miss the closest pair when the other geometry also has a `boundsTree`. So no `boundsTree` is set on the other geometry, and the query always walks the mesh with fewer triangles.
- **Rounded-box fit.** A rounded-corner body grows uniformly by the smallest amount, found by bisection on the exact rounded-box SDF, that keeps clearance plus wall at every corner. This replaced "size of the parts plus 2 × (clearance + wall)", which left corners short. Fillets use 6 segments.
- **Cone fit.** A scan over the height, refined by golden-section search, finds the smallest volume (h·R²) with the top-to-base ratio kept. This also works for a pointed cone (d2 = 0).
- **Chord-aware organic surfaces.** The surface correction samples quad centres, diagonals, edge midpoints and triangle centroids, not just the control points. Without this, gaps between samples came out at 2.7–2.9 mm instead of 6 mm.
- **Own STEP writer.** replicad always writes AP242, so `STEPCAFControl_Writer` is called directly with `write.step.schema` set (4 = AP214IS, 5 = AP242DIS).
- **Hollow B-spline bodies** use `BRepOffsetAPI_MakeOffsetShape.PerformBySimple`, because `MakeThickSolidBySimple` failed on these surfaces.
- **WASM before the app script.** The gz/base64 OpenCascade blobs sit before the app script in the HTML. Placed after it, they made the page stall while it parsed them.

**Against the performance budget (section 8)**

- **Live checks**: met, at about 1 ms per check with 60 parts against a 16 ms budget.
- **Orbit at 60 fps**: not measured. It needs a real GPU, and the tests use software rendering.
- **A 50 MB STEP import**: not yet tried. Progress and Cancel are tested with a small assembly.
- **File size**: 14.85 MiB (15.57 MB), at the 15 MB budget. The OpenCascade binaries are about 13 MB of that.

**v1.0.1, 24 Nov 2026: hotfix for the freeze with large STEP assemblies.** The live fit check ran on the main thread on every change, and its cost grew sharply with imported assemblies.

- A live check went from 6.5 s to about 2.5 ms.
- Long tasks during a drag went from 5.5 s in total to 154 ms.
- With 2 × 10 MB plus 2 smaller files (about 1,100 parts), the worst freeze while dragging is under 0.1 s.

**v1.1.0, 25 Nov 2026** (144 browser checks in 12 suites, plus 56 checks under Node, all passing on build `632ee80eb117`, 14.95 MB). The preview channel (`npm run build:next`, its own saved data) was used for development while v1.0.1 stayed in use.

*Selecting and deleting*

- Delete removes every selected part at once, from the Delete key, the right-click menu or the inspector.
- Pointing at a Delete button previews the layout without those parts, with the body refitted. The message that follows has **Undo**.
- In the parts list, Ctrl/Cmd-click adds or removes a part, Shift-click selects a range, and Ctrl/Cmd + A selects every component.

*Assemblies*

- A STEP sub-assembly keeps the file's tree: nested assemblies in the parts list, and one row with ×N for a part used N times.
- In the view, the first click picks the top assembly, each further click goes one level in, and double-click or Alt-click picks the part.
- An assembly moves as one, and the gaps inside it are not reported. *Move parts separately* frees its parts.
- Group and Ungroup (Ctrl/Cmd + G, Ctrl/Cmd + Shift + G), and Merge into one part.
- STEP and GLB exports keep the tree. STEP products carry their names, and located shapes are written correctly.

*Import*

- **Several files at once**, picked or dropped. One options sheet covers them all, and files can be left out.
- **A progress panel** at the top right of the view has a row per file: stage, progress bar, time left, Cancel and Retry. The panel does not block the app, and files dropped meanwhile join the queue.
- **Each file is placed** clear of the ones before it. Parts are added only between drags, because a drag ends by writing back the parts it started with.
- **Speed and memory:**
  - A pool of 2–3 STEP readers (from the core count and memory), with a byte budget so large files don't all run together. The wasm is compiled once and handed to each reader, which then starts in about 0.3 s.
  - Each reader reads the file itself, and is restarted after files over 8 MB to give its memory back.
  - Mesh writes go to IndexedDB in one transaction.
  - Building the parts yields to the page about every 12 ms, using `scheduler.yield` or a MessageChannel rather than timers, so a background tab doesn't slow it down.
  - Copies of a part placed the same way round share one mesh. For example, `nested.step` has 21 parts on 8 meshes.
- **A big STEP file on its own is shared out between the readers** (`src/cad/stepSplit.ts`).
  - Each piece keeps the whole product structure but only some of the solids. Pieces are runs of parts in file order, balanced by the size of their geometry.
  - References to solids that are left out are dropped from lists. A statement that points at one directly, such as a colour, is dropped.
  - The pieces' trees are put back together: they match node for node, except top-level shapes, which are lined up by name. Meshes are numbered in file order.
  - With a single top-level product, every piece meshes at the tolerance the whole model would get (0.1 % of its size, estimated from its points).
  - If the pieces don't fit back together, the file is read whole.
  - Under Node: same solids, names, places, order and mesh density as reading whole, on all 5 fixtures. A 10.4 MB, 480-part file reads in about 4.1 s instead of 10.7 s with 3 readers (2.6×). A 2.5 MB, 120-part file reads 2.4× faster.

*Generated bodies around imported parts*

- Organic and Pebble bodies follow the real shape of imported meshes, not their bounding boxes (`src/app/meshSdf.ts`).
- Each mesh gets a small distance grid (up to 110k cells, about 28 across its longest side):
  - exact distances to the triangles in a two-cell band
  - further out, each cell measures exactly to its neighbours' nearest triangles, sweeping forward and back
  - inside or outside from a flood fill through cells the surface doesn't cross
  - values lowered by a third of a cell, so a part never reads thinner than it is
- The grids are built in the body worker. Each mesh's triangles are sent once, and its grid is cached by mesh.
- Meshes that fill their box (over 92 %) keep the box. Grids go to the 40 largest parts of at least 8 mm, within 0.3 s for drafts and 6 s for full builds.
- Results: the grid never reads further than the true distance (worst +0.02 mm). Within 10 mm it is at most 0.4–0.8 mm nearer (mean 0.15–0.24 mm). An Organic body around an imported cylinder is 104 % of the body around the drawn cylinder, against 122 % when built around its box. A Pebble body is 102 %, against 113 %. An L-bracket body is 44.8 cm³, against 68.1 cm³ around its box. Clearance plus wall is kept from the real surface.

*Design review* (`src/app/review.ts`, the Review tab)

- Notes on Form, Use and Make, marked Important, Consider or Idea, with *What works*. They are worked out from the shapes and the part names.
- The tab shows an estimated mass (from typical densities) and the angle at which the product tips over.
- Actions: Show, Apply (one undo), Try as new variant, and Set aside.
- Compare has a review column, and the JSON report lists the open notes.

*Look and feel*

- A cleaner, Apple-like design: glass panels, segmented controls, tabs in the right panel, and a compact dimensions card with *Details*.
- **Theme**: Auto (follows the system, the default), Light or Dark.
- Every visible text meets WCAG AA in both themes. On 338 texts the lowest ratio is 4.7:1 in both, with medians of 8.85:1 (light) and 8.15:1 (dark), within 20 % of each other.

*Tests made robust on a loaded machine*

- View changes wait for the camera to arrive.
- The rename field takes focus back if a closing menu takes it in the first moments.
- The push drag in m1 is about 60 mm. At about 85 mm, sliding the bracket 18 mm sideways becomes shorter than carrying it 73 mm, and push rightly takes it.

*Not done in 1.1, kept for later*

- Push and fitted box bodies still use each part's bounding box. The live checks, and Organic and Pebble bodies, use the real shapes.
- STL files are still read on the main thread, one at a time.

**v1.9.0, 27 Nov 2026** (222 browser checks in 20 suites, plus 170 checks under Node, all passing on build `17d8c757a519`, 17.69 MB).

*Typed distance and tilt for the section*

- **Why:** the v1.8.0 panel showed the plane's Euler turn (Rx −90 for a plain Y cut) and its offset along the normal. Neither reads as "how far" and "what angle".
- **Model:** a section keeps `base`, the axis it was cut across (`makeSection(…, base)`; when none is given, the axis nearest the normal).
  - The **distance** is the pivot's coordinate along `base` (`sectionDistance`, `withDistance`, which moves the pivot along that axis).
  - The **tilt** is two angles about the other two world axes, ascending (X and Z for a Y cut, Y and Z for X, X and Y for Z). It is read as the plane's turn after the square cut's own turn: q = R(second) · R(first) · R(base, spin) · q_square, using the Euler orders ZYX, ZXY and YXZ (`sectionTilt`, `withTilt`). The spin about the normal is kept but not shown.
  - Tilting is about the pivot, so the distance doesn't change.
- **Panel:** the slider and **Distance** field drive the distance (range: the model along the axis ±5 mm). **Tilt** has two fields labelled with their axis, in the axis colours. Rx, Ry and Rz are gone.
- **After a drag** (as with a part's value fields): letting go of the handle puts the cursor in the field that changed, with its text selected.
  - The blue arrow gives **Distance**; a ring gives the tilt that changed more. In-plane moves and spin take no focus.
  - A number and Enter set the value. A key that can't be part of a number leaves the field and runs as a shortcut.
  - The focus request is used once, so a later cut doesn't take the cursor.
- **The readout** by the handle shows *Section across Y[, tilted]*, the distance and the two tilts. The moved value is highlighted while dragging.

*The Open-SmartWatch example is removed*

- The user found it a poor first experience.
- Removed:
  - the start card (five cards now, three to a row with the last row centred);
  - *Project › Open the Open-SmartWatch example* and `openWatchExample`;
  - the home page card and foot button;
  - the About credit;
  - the file store fallback (`cacheGet` reads only the browser store);
  - the `watch` capture in `capture-home.mjs` and `home-assets.py`;
  - the guide's entries;
  - the files: `src/app/watch.ts`, `src/app/exampleFiles.ts`, `src/assets/examples/open-smartwatch.zip`, `src/assets/home/watch.webp`, `build/watch-example.node.ts`, the `.zip` loader in `build/build.mjs` and its type declaration, and NOTICE.md's Open-Smartwatch entry.
- The build is 0.14 MB smaller than 1.8.0.
- A project still showing the watch from the autosave will be missing its meshes after the update, because their bytes came from the app. Opening another project clears it.

*Tests*

- m18 is replaced by four checks: five start cards, three then two centred, the phone card works; no watch in the Project menu; none on the home page, and the foot's phone button works.
- m19:
  - The arrow check now types a distance into the focused field.
  - The ring check reads the tilt fields and checks the focus.
  - A new check types tilts 30 and −20 (normal checked) and a distance (tilt kept).
  - The watch check becomes a dark-theme phone cut across X.
- section.node.ts: ten more checks for tilt and distance.

**v1.8.0, 27 Nov 2026** (233 browser checks in 20 suites, plus 160 checks under Node, all passing on build `51b1d620b387`, 17.83 MB).

*Section tools: any plane, moved and turned like a part, with hatched cut faces*

- **The plane** (`viewport/section.ts`) has three stored fields:
  - `origin`: the pivot, where the handle sits.
  - `rotation`: degrees XYZ, as for a part. Local Z is the normal.
  - `flip`.

  `axis` (set when the normal lies along X, Y or Z) and `offset` (normal · origin) are derived from them, so the old axis cut reads the same: `offset` 60 across Z keeps z ≤ 60. Unflipped keeps the side behind the normal, so the clip plane is (−n, o); flipped, it is (n, o).
- **Starting a cut:** *Cut across X/Y/Z* (and **X** for Z) puts the plane through the middle of the model, square to the axis. It is flipped so that the half facing the camera is removed. Before this, a Y cut from the default view kept the near half, so nothing looked cut.
- **The panel** has:
  - the axis badge (∠ when tilted);
  - the offset slider (the model's extent along the normal, ±5 mm) and an Offset field that follows the inch setting;
  - Rx, Ry and Rz fields;
  - *Handle*, *Flip*, *Hatch* (kept in prefs) and close.
- **The handle:** with no part picked, the move handle sits on the plane (pseudo id `__section__`) and turns with it. Moves are worked out in the plane's frame:
  - The blue arrow moves along the normal. It snaps the offset itself to the step (whole mm with Snap 1 mm).
  - The in-plane arrows slide the pivot.
  - The rings turn the plane in 15° steps.

  The readout shows the offset and the normal, plus the change while dragging. Esc puts the plane back. Picking a part takes the handle; *Handle* clears the selection to give it back.
- **Hatched cut faces:** each cut part gets a stencil cap, drawn in two passes.
  1. The part's own clipped mesh (no colour or depth, both sides drawn) inverts the stencil for each face along the ray. An odd count means inside, so a hollow body's wall comes out as a ring.
  2. A large quad on the plane draws where the stencil is set, then clears it for the next part.

  Parts render in pairs (1+2k, 2+2k) before everything else. Bodies' pairs go between the transparent passes (8.0x), with a polygon offset so that a part's face wins where both are.
- **Patterns** (`HATCH_STYLES`, 8): 45° and 135° first, then wider spacings, cross-hatch, 0°, 90° and a 22.5° cross.
  - Neighbours are cut parts whose boxes are within 2 % of the model's size (at least 1 mm). Each part's two nearest within 15 % also count, because the phone's parts sit further apart than 2 %.
  - Patterns come from a greedy colouring, most-connected part first and ties in list order, so the result is stable.
  - A part's lines are its colour darkened, on a lighter ground of the same colour. Bodies get faint 60° lines, 2.4 times wider.
  - Spacing is the model's diagonal / 110, kept within 0.35–4 mm. The shader keeps lines about a pixel wide and fades them to their average tone once they come within a few pixels of each other, so there is no moiré when zoomed out.
  - Lines are measured in the plane from a fixed anchor, so they stay put as the plane moves along its normal.
- **Picking** ignores hits on the removed half. A click there finds the cut face or what is behind it.
- Snapshots and copies (`capture`) draw the hatch. The plane's dashed outline is left out of them, as before.

*Tests*

- m19 (new, 12 checks):
  - Cut across Y: the camera is on the removed side, the handle is on the plane, the HUD is right.
  - The blue arrow: the plane moves while dragging, Esc restores it, it moves in whole mm and only along the normal, and the field and clip plane follow.
  - The in-plane arrows: the pivot moves, the cut doesn't.
  - A ring: 15° steps, a tilted cut, the clip normal and constant, and the offset along the new normal.
  - Typed Rx and offset, then a preset squares the plane again.
  - A part takes the handle, and *Handle* gives it back.
  - Hatch on the phone: at least 3 parts cut, neighbours differ, one face each.
  - Hatch off: no faces or stencil meshes, the setting is kept in prefs, the snapshot differs.
  - The removed half can't be picked.
  - Flip and closing.
  - The watch cut across X in dark mode: core, battery and spacer get three patterns.
- section.node.ts (new, 18 checks): axis presets, which side is kept, a tilted frame, `withOffset`, the slider range, and pattern assignment on a row, on a grid with touching corners and on spaced parts.
- m5's section check passes unchanged.

**v1.7.0, 26 Nov 2026** (221 browser checks in 19 suites, plus 142 checks under Node, all passing on build `8dd6aa550346`, 17.81 MB).

*The Open-SmartWatch example, from real STEP files*

- **Source:** the user's download of the Open-Smartwatch `3d-files` repository (Paul's 3D Things and contributors, github.com/Open-Smartwatch/3d-files), the *sleek case, light edition, round display, 1.6 mm PCB, 20 mm straps* folder. Its GitHub pages were blocked to fetching, so the user supplied the files. The repository has no licence file: the example credits it in NOTICE.md, and is for internal use until Legal has looked at it.
- **Parts used:** `watch_core.STEP` (board and display, one solid), `battery.STEP` (round LiPo), `spacer.STEP` (0.36 mm), `button.STEP` (four times). The case halves and the screws are left out: the study is to find the body.
- **Built in:** `build/watch-example.node.ts` (run with `OSW_DIR=<unzipped folder>`) reads each file with occt-import-js at the importer's own tolerance, centres the mesh (io/meshbin) and writes `src/assets/examples/open-smartwatch.zip` (99 KB): the meshes, the original files and `parts.json` (each file's centre and size). esbuild inlines it (`'.zip': 'binary'`). `app/exampleFiles` answers the browser file store's reads for those ids, so the example loads, saves (the `.dps` carries them) and exports its real solids even with the store empty or unavailable.
- **Placement, fitted to `complete-watch.STEP`:** each part's surface centroid and principal axes (exact triangle second moments) in its own file and in the assembly, then the rotation of the four with the right sign of axes that best matches the vertices. Core and battery: no turn; battery 9.26 mm down. Spacer: half a turn about the file's Y, 5.12 mm down. Buttons: their axis points out along a radius 32.28° either side of X, the box centre 19.9 mm out and 3.33 mm under the board's top (a first try along X put them 0.6 mm into the board). Then the file's Y-up turned to the studio's Z-up (90° about X).
- **The study:** clearance 0.3 mm and wall 1.2 mm (a printed case). Pair rules: buttons ↔ core and spacer ↔ (core, battery) *Can touch*. Configs: *Sleek stack* (all 28 checks pass), *Bigger battery* (a 34.7 × 5 mm cylinder in the LiPo's place with its top where the LiPo's is; the body grows 1.3 mm) and *No spacer* (the battery 0.1 mm under the board: one issue). The shrink wrap option shows first.
- **Entry points:** a sixth start screen card (*Phone example* is a card now too, in a 3 × 2 grid), *Project › Open the Open-SmartWatch example*, and on the home page a card with a picture of the watch in the CAD section (`watch.webp`, taken by `capture-home.mjs watch`) and a button at the foot.

*Found on the way*

- **Clearance warnings from boxes of imported parts.** The *Clearance* row and the parts list's warning signs come from box gaps (store `conflicts`), so the watch showed "4 pairs under 0.3 mm" (the angled buttons' boxes reach the spacer) while every real-shape check passed. The live checks now record each component pair they measured clear, with the positions, sizes and gap it depended on (`pairSig`). `clearanceWarnings` (app/checksState) drops a box conflict that involves a mesh when the same arrangement was measured clear. Primitives keep the box answer; tests that read `store.conflicts` see the same as before.
- **The exact check on real solids.** It used to measure an imported STEP part on a faceted solid of its mesh (a box over 4000 triangles), and took 55 s for the watch (the touching pairs' shared volume on faceted solids). It now builds the file's own solid (up to 25 MB files): 2.9 s, and exact. Each STEP file is read once per request (a memo of the bytes, sent as one buffer) and the CAD worker keeps the last 8 files by key, so the export after the check doesn't read them again. Before, every part of a file read the whole file again.
- **Opening a project fits the view** after the scene has its parts (the fit ran a moment too early and framed the old project's size).
- **Volumes under 0.1 L** show in mL on the body type bar (*37 mL*, not *0.04 L*).
- **A mesh part's size fields** set its box, not a scaled copy of the mesh, so the bigger cell is a shape added in its place, not a stretched LiPo.

*Tests*

- m18 (new, 15): the start cards; opening (names, files, the wrap option); the stack (0.1 mm under the spacer, the board on it, the height) and the buttons' radius, angle and direction; no issues as built and two Can touch rules; box-only conflicts hidden and a button moved into the stack shown; a button pushed into the board is an overlap; mL; the bigger cell (a cylinder, 5 mm, top kept, body +1–1.6 mm); the one issue without the spacer; STEP export (named parts, at least the files' B-rep faces, no faceted part, the exact check passing in under 20 s); the `.dps` carrying meshes and files; a reload with the file store deleted; the Project menu and Undo; the home page card and foot button.

**v1.6.0, 26 Nov 2026** (206 browser checks in 18 suites, plus 142 checks under Node, all passing on build `8a5774920b0a`, 17.67 MB).

*Scroll zoom as quick as orbiting*

- **Cause:** OrbitControls zooms by 0.95^(zoomSpeed × |Δ| / 100) per wheel event: a mouse notch (Δ 100) moved the camera 5 %, while a drag orbits a large angle. It felt sluggish next to orbiting.
- **Fix:** a wheel listener on the canvas in the capture phase, ahead of OrbitControls (the same way the studio already takes pointer-down first). It calls the controls' own zoom-to-cursor dolly, so the point under the pointer stays put, with 2.5 times the delta: a notch is now about 13 %. A notch (|Δ| ≥ 100 after the gain) is spread over a few frames (32 % of what is left each frame) so it glides; small trackpad deltas apply at once so the view follows the fingers; a pinch (Ctrl + wheel) uses 10 times the delta, at once. Line and page delta modes are scaled to pixels. Ignored while a drag is under way; the keyboard + and − keep their own step.
- About 0.003 ms an event. Measured: a notch takes the distance to 0.927 on the first frame and 0.868 when it settles (expected 0.95^2.75 = 0.8685); 25 trackpad steps of 12 px out ×1.527; an orthographic notch zoom ×1.151.

*Config, not variant*

- Every word the user reads says *config*: the bar (*Configs*), tab names (*Config A*, *Config B*…), *Duplicate this config*, *Delete config*, the inspector, Compare, Export (*PNG of every config*), Review (*Try as new config*), snapshots (*Every config*), notices, undo labels, the CSV head (*Config*) and the study report (*Configs compared*).
- The data model, the `.dps` format and the JSON report keys keep `variants` and `variantId`, so files open both ways.
- Opening an older project renames the names the studio gave (*Variant A*, *Variant copy*) to *Config A*, *Config copy*, unless that name is already taken; names the user typed are kept.

*Home page around five value points*

- A row of five numbered cards under the hero, each opening its section: (1) your CAD in configs, with clearances and contacts instead of mates; (2) shapes on the go, for keep-outs and stand-ins; (3) the parts catalog; (4) the four body types; (5) the STEP export of the body with every part, and the study report.
- Each section shows the studio itself. `build/capture-home.mjs` opens the preview build in headless Chromium at twice the pixel density, light theme, with the phone example, and takes: the *Clearance between these* panel (Battery and Charging coil) and the config bar; the open *Add shape* menu, and the *Dimensions* and *Keep-out* sections of a 12 × 6 mm cylinder stand-in with 2 mm keep-out; the open *Import* menu; the Export dialog with STEP and PDF ticked; the study report; and the four body types. Menus and the dialog are taken alone on a clear background, without their shadow (the page draws its own, which a crop would cut). The sandbox has no SF Pro, so it uses TeX Gyre Heros (a Helvetica) for the captures.
- `build/home-assets.py` turns them into WebP at twice the size shown (10 stills, 0.24 MB) and `bodies.gif`: the phone isometric from the back right, orthographic, so the parts show through; each body type held 1.6 s, then a 0.3 s cross-fade of the model only (the type bar and the size card switch at once, since their text moves). 698 × 726, 128 colours, no dithering, 0.44 MB. Tried and dropped: Bayer dithering (0.81 MB, noisy), the front isometric view (the display hides every part), and a full-width crop (the type bar's text too small).
- Kept live from the phone example: the parts picture, the clearance close-up, the body volumes (now text cards beside the animation), the config pictures and the Compare table. Dropped: the body pictures, the example snapshot, the ZIP list and the drawn report likeness (replaced by the real pages). The showcase renders 5 pictures instead of 10, ready in about 3.4 s here.
- The pictures of the studio are light-theme pictures, so they sit on a light stage in the dark theme as well.
- Assets are inlined with esbuild's `dataurl` loader (`.webp` added). The file is 17.67 MB (16.85 MB in v1.5.1); the size warning is now at 19 MB.

*Tests*

- m17 (new, 12): the wheel notch rate and easing, trackpad and pinch, the orthographic rate, the handler cost; no *variant* anywhere in the studio, Compare or Export; the CSV head; the migration of automatic names (and a clash, and typed names); the five value points in order, each section with its pictures (inline WebP, loaded, at 2×, under 1.4 MB with the animation), the animation (four held frames, looping, described, pausable), a narrow window.
- m16: the home checks follow the new page (5 live pictures, the export section). m0, m4, m5, m10: the Config names. report.node (+1): the report never says *variant*.

**v1.5.1, 26 Nov 2026** (194 browser checks in 17 suites, plus 141 checks under Node, all passing on build `e4f2f3e4a98f`, 16.85 MB).

*The home page's hero is a screen recording*

- **Source:** the user's recording of the studio with the phone example, 50 s of 2410 × 1604 at 120 fps (105 MB H.264). It stays out of the repo; `build/hero-gif.sh` makes `src/assets/hero.gif` from it.
- **Encoding:** twice the speed (a 25 s loop), 10 frames a second, 600 px wide. 80 colours from a palette weighted to what changes between frames (`stats_mode=diff`), no dithering (flat UI colours stay flat), and only the changed rectangle stored per frame. Then `gifsicle -O3 --lossy=50`: 2.5 MB → 1.58 MB, 246 frames, looping. Tried and dropped: 720 px (2.3 MB after lossy), 8 fps (only 8 % smaller and jerkier), and dropping repeated frames (larger, as the rectangles grew).
- **Instant:** esbuild inlines it as a data URL (`loader: {'.gif': 'dataurl'}`), so there is nothing to fetch. It shows about 0.15–0.2 s after the click, including opening the page. The base64 adds 2.1 MB, so the file is 16.85 MB; the size warning is now at 17 MB.
- **Pause:** a GIF can't be paused, so the button draws the frame showing at that moment on a canvas over it, and hides the canvas to play again. *Prefers reduced motion* starts it held (WCAG 2.2.2, content that moves for more than 5 s).
- The figure chips moved from over the picture to a row under it, so they no longer cover the recorded UI. The showcase no longer renders a hero picture.

*Tests*

- m16 (+1, 13): the hero is an inline data URL under 2.2 MB, a looping 600 × 399 GIF of over 200 frames with a description, showing within 1.5 s of the click. It moves, holds when paused (same pixels 1.2 s apart), and moves again. With reduced motion it starts held.

**v1.5.0, 26 Nov 2026** (193 browser checks in 17 suites, plus 141 checks under Node, all passing on build `f2affd20c2bc`, 14.84 MB).

*Shrink wrap body*

- **What it is:** a body drawn tight over the parts like a film. It runs straight from part to part, with large-radius corners and only a few concave steps. It sits between Organic (follows every part) and Box. `ShapeType 'wrap'`, one parameter, *span* (4–80 mm, default 24).
- **How it's built** (the same slice → ring → B-spline pipeline as Organic, with different slice fields):
  - The islands are joined with a slim bridge (max(4 mm, 2 cells)), then shallow pockets in plan are filled (`fillShallow`). Pockets are the parts of the convex hull outside the region, labelled 4-connected; one whose deepest point is less than 0.4 × span from the hull edge is filled. Then each slice is closed with a disc of radius max(span, 3 cells).
  - In height, the interior slices are closed over ±span (`closeHeights`, a min then a max pass). Runs of outside cells with inside above and below, shallower than 0.4 × span, are filled (`fillShallowHeights`, using distance transforms). Then the plan fill runs again.
  - The three end slices are the closed slice next to them, inset by a rounded profile, so the caps match the walls.
  - Fewer poles (56 around at full quality, 32 in drafts) and rows every 6 mm (12 in drafts) keep the faces calm. Blend is fixed at 2.
  - If the result fails its checks, it tries span × 1.6, then the organic convex variant, then a pebble.
- **Results:** phone example 0.117 L, against box 0.189 L, organic 0.119 L and pebble 0.132 L. Sample device: organic 0.65 L, shrink wrap 0.77 L, pebble 0.93 L, box 1.07 L. On the stress layouts (28 slotted stacks) there were no failures and 3 fallbacks; median 292 ms at full quality. The outline turns 51° beyond convex per ring in the phone, against 109° for organic.
- The enclosure worker no longer imports all of three.js (hand-written rotation columns, and Earcut for the caps). That paid for the new code within the 15 MB budget, as did minifying the CSS.

*Snapshots*

- `Viewport.capture()` renders a clean frame (no selection, hover, warnings or section frame; grid optional) at a pixel ratio of k (2 by default, capped at 4096 px), copies it to a 2D canvas, and restores the view. Edges are drawn in the light theme on white whatever the app theme.
- `compose()` adds the optional caption strip (project · variant, then view · projection · body size · date, plus the mark) and the axes triad, drawn from the live camera.
- Copy uses `ClipboardItem` with a promise of the blob, so it still counts as inside the click. Without clipboard access the PNG is downloaded instead, and the toast says so. Ctrl/Cmd + C copies when no text is selected (Cmd + Shift + C would open the browser's inspector).
- *Every variant* locks the view (`Viewport.lockView`, so switching variants doesn't refit), shows each variant, waits until no shown generated body is being built, then captures. Afterwards it puts the variant and the selection back.

*Study report*

- `src/io/pdf.ts` is a small PDF writer: standard Helvetica and Helvetica-Bold (WinAnsi, with AFM widths for fitting and wrapping text, so nothing is embedded), FlateDecode page contents, DCTDecode JPEGs, and an xref with real offsets. Each picture is stored once, however many pages show it.
- `src/io/report.ts` lays out the pages: a summary (result box, comparison table, outer-volume bars against the first variant, thumbnails), then a page per variant (status pills, picture, key figures, issues), each with a footer and page numbers.
- `src/ui/studyReport.ts` takes the figures from the Compare rows (in the units shown), and the pictures from *Every variant* at 1.5× with axes and no caption.

*Logo, home page and phone example*

- The mark is four isometric blocks coming together (`ui/logoMark.ts`). It is the favicon (an SVG data URL) and the top-left logo.
- The home page opens from the logo. Its pictures are made once per session from `phoneProject()`, never from the project on screen. Bodies are built in the worker through `encloseAsync` (jobs marked `x:` so they don't show as "building"), and drawn by a separate, off-screen `Viewport`. The main view's edge colours are restored afterwards, since they are shared module state. Pictures are ready in about 4.7 s here.
- Sections: hero (shrink wrap body, live figures), four steps, the ten parts with a legend, the four bodies with volume against the box, the slim variant's issue (a side close-up with the gap marked), variants with a compare table, sharing (an example copy with its caption, the ZIP list and a likeness of the report), export formats, and privacy.
- `openPhoneExample()` loads the phone as one undoable step with only the shrink wrap showing, and the toast offers Undo.

*Tests*

- `tests/m16.test.mjs` (12): favicon and logo; the home page (pictures, figures, issue, compare, and the project on screen untouched); Esc and reopening; the phone example and Undo; snapshot preview size, caption, transparency; copy (stubbed clipboard) and Ctrl+C; the ZIP of every variant (same size each, camera unchanged); the PDF from the menu (pages, xref); Export with PDF and PNGs; the shrink wrap in the switch and the inspector.
- `tests/wrap.node.ts` (9): the phone (holds every part, sizes against box, pebble and organic, less turning than organic, no folds); a 6 mm pocket bridged and a 30 mm one kept; span.
- `tests/report.node.ts` (17): WinAnsi, widths, fitting and wrapping; the JPEG header; pages, xref offsets, fonts, one stored picture drawn six times; the text of each page read back from the inflated streams. The written file passes `qpdf --check`.
- `cad.node.ts` (+1): the shrink wrap as a B-spline solid, and shelled when hollow.
- m3 now expects four body options. m1–m3 test the preview build by default, like the others (`DPS_CHANNEL=stable` for the stable file).

**v1.4.1, 26 Nov 2026** (181 browser checks in 16 suites, plus 114 checks under Node, all passing on build `e8434df0c2b4`, 14.98 MB).

*Organic bodies no longer fold into slots*

- **The glitch the user saw** (a thin sheet across the top of an organic body) was the loft folding over itself. Where parts leave a narrow slot open to the outside, the slice outline runs deep into it. A slot that comes and goes from height to height can't be lofted, and the surface folds into the body as a thin fin. Stress-testing the user's six STEP files in 150 random stacks found folds up to 28 mm across in about one layout in ten, and up to 21 mm in slotted primitive layouts. None of them failed the containment check, because a fold crosses each ray twice.
- **Fix 1, closing each slice** (`closeSlice`): after the islands are joined, each slice region is closed with a disc of radius max(blend, 3 cells). It is dilated, then eroded, using two exact Euclidean distance transforms (Felzenszwalb–Huttenlocher). That fills slots narrower than twice the radius and rounds inner corners. Closing never removes any of the region, so containment can't get worse. The result only replaces the field where it lies more than a cell inside, so outlines that don't change keep their interpolated position.
- **Fix 2, a fold check** (`foldSize`): every row of the output grid (a loop around the body) is tested for crossing itself in plan, and the smaller loop at each crossing is measured. A fold over 1.5 mm fails the build's check, so the looser variants are tried (twice the blend, then convex slices). `Enclosure.fold` reports it.
- **Results:** on 150 random stacks of the six files the largest fold went from 27.6 mm to 0.9 mm, with fewer fallbacks (31 → 28) and slightly smaller bodies on average. On the slotted primitives it went from 21.1 mm to 0.8 mm, with fallbacks down from 12 to 7. Build time is up by about 5 %.
- **The live wall check** allows 0.05 mm against generated bodies (`WALL_MESH_SLACK`). Their mesh sits a few hundredths of a mm inside the true surface between vertices. The sample's organic body had read 2.98 mm against 3 by chance. Raising the build target instead made OpenCascade's inward offset for hollow STEP export fail, so the target stays at clearance + wall + 0.05.

*Views*

- **Iso** is now a true isometric view, direction (1, −1, 1)/√3; before, it was (1, −1, 0.85). It is still the home view.
- **New: Dimetric** (key 8), direction (1/3, −√7/3, 1/3), as in ISO 5456-3. X and Z are drawn at the same scale and Y (depth) at half. On screen the X axis drops 7.2° and the depth axis rises 41.4°.
- **The projection** is now a two-way choice in the view bar (*Perspective* | *Orthographic*, O still switches). The old single button showed the current state, which read as fixed. The choice is kept in the preferences (`Prefs.projection`).

*Tests*

- `tests/sdf.node.ts` (+5, 16): an 8 mm slot in a U of plates is filled, and four slotted-plate layouts that folded 3–21 mm before (all four failed on 1.4.0) don't fold and pass their checks.
- `tests/m15.test.mjs` (8): both views, measured in orthographic from the on-screen length and angle of each axis; the projection choice, O, and keeping it after a reload; the shortcuts list.
- m0 picks *Orthographic* from the new control.

**v1.4.0, 25 Nov 2026** (173 browser checks in 15 suites, plus 109 checks under Node, all passing on build `c9cde15cc511`, 14.98 MB).

*Sub-assemblies made by hand*

- **Make sub-assembly** (right-click in the view or the list, the inspector, or Ctrl/Cmd + G) works on the selection as groups: each wholly selected sub-assembly (the outermost) moves in as a whole, and the other parts one by one (`selectionItems` without splitting). The new sub-assembly goes in the deepest assembly the groups share (`commonParent`), moves as one, and opens its name field in the list (`renamingAsm`); Esc keeps *Sub-assembly*.
- **Add to** *X*: a sub-assembly picked with other parts takes them in. **Take out of** *X*: a part or a nested sub-assembly moves up one level. `moveInto` re-parents refs with a cycle guard and clears the *moved* mark; empty sub-assemblies are pruned.
- Gaps set between parts stay on them; ungrouping rewrites `a:` refs to the contents, as before. Each step is one undo.

*Parts that may touch: through, then flush*

- Push skips pairs whose gap is under 0.01 mm (`TOUCH_GAP`), and so do the box conflicts, so a part can be dragged through one it may touch. (Before, push still kept them apart by their boxes, and two parts set to touch could not be brought together: the bug the user saw.)
- On letting go, `snapToContact` (src/checks/live.ts) looks for the shortest move along ±X, ±Y or ±Z that leaves the moved parts clear of every part they may touch and overlap. It tests the real shapes (BVH crossing plus inside tests), marches out in 12 steps and halves the step to 0.001 mm, tries the directions in order of their box bound and skips any that can't beat the best so far. A move back the way the part came wins near-ties (0.25 mm). The result is 0.001 mm past contact, so rounding the position can't put it back inside. The rotation is never changed.
- After the snap, push runs again for the other parts and the body refits, in the same undo step. A message names the part, the axis and the distance; the move readout shows the net move. Alt while dragging leaves the part inside (still reported as an overlap).
- A 160k-triangle sphere against a 77k-triangle knot snaps in about 15 ms (150 ms the first time, building the BVH).

*Tests*

- `tests/assemblies.node.ts` (12): selection to groups, the shared parent, re-parenting with the cycle guard, pruning.
- `tests/pairs.node.ts` (+8, 34): push passes through, snapping back the short way, the nearest face, nothing to do when apart, a part sunk in a slab with its group, a cube against a sphere (boxes overlapping, shapes apart; inside, out to touching), and the live check finding it touching.
- `tests/m14.test.mjs` (11): Make sub-assembly from the right-click menu with the name typed, moving it as one and picking it with a double-click, one part alone, Add to, Take out of, nesting, taking a nested one out and ungrouping, undo; dragging the battery into the PCB (nothing pushed, flush on release, X and Z kept, not turned, net move shown) and Alt leaving it inside.
- m9 closes the new sub-assembly's name field before looking for its row.

**v1.3.0, 25 Nov 2026** (162 browser checks in 14 suites, plus 89 checks under Node, all passing on build `c49853177c5e`, 14.98 MB).

*Clearance between chosen parts*

- **Model** (`Variant.pairRules`, `src/app/pairRules.ts`): a rule holds two or more groups of refs (`p:<part>` or `a:<assembly>`, the latter meaning every part in it at any depth, including ones added later) and a gap in mm. It applies between parts of different groups. 0 means the parts may touch.
- **Which rule wins**: the pair's two refs scored by specificity (a part 1000, an assembly its depth), then the newest. Lookups are indexed per part and memoised, so push and the checks stay fast.
- **From a selection** (the decision: no matrix or rules table): the selection becomes groups, one per wholly selected assembly (the outermost) and one per other part. A single loose assembly stands for its direct contents. The inspector's *Clearance between these* offers Default, Custom (mm) or Can touch; *Mixed* shows when several gaps apply inside. The right-click menu has *Clearance between these…*, which focuses it.
- **Setting** replaces every rule wholly inside the selection (each of its groups within one selection group, no two in the same one), so the latest choice for what is selected is what applies. A larger gap pushes the other groups out at once, from the first group picked.
- **Push**: each solid carries its part, so the gap is chosen per part pair, also inside rigid items. The broad phase grows by the largest rule gap.
- **Live checks**: the need comes from the rule, and the issue text says so ("need 8, set between them"). For parts that may touch, contact is measured for depth: points on the surface (vertices and points along each edge, 0.5 mm apart, up to 16 per edge) are tested against the other part's exact distance function, or against its mesh (closest point, then a ray-parity inside test). More than 0.02 mm in is an overlap. That catches a part wholly inside another, and two bars crossing in a plus with no corner inside.
- **Exact check**: the same needs, now also skipping pairs inside one rigid unit (as the live checks do). For parts that may touch, the kernel measures their common volume; over 0.01 mm³ is an overlap.
- **Upkeep**: rules lose refs to deleted parts and assemblies on every change (a rule left with one group goes). Ungrouping puts the assembly's contents in its place; merging puts the merged part. Duplicating a variant copies its rules. Opened files keep only well-formed rules. The JSON report lists them by name.
- **Inspector**: a part lists the gaps set to it (with *via* an assembly where inherited), each with Remove. A loose assembly gets the choice for its own parts.

*Tests*

- `tests/pairs.node.ts` (26): which rule wins, selection to groups, replace and rewrite, push and box conflicts at 0 and 8 mm, a rule inside a rigid item, and touching against overlapping on exact shapes and meshes (flush, 0.4–0.5 mm in, wholly inside, a plus crossing).
- `tests/m13.test.mjs` (12): the inspector choice, flush with nothing pushed, the exact check agreeing (flush passes, 0.5 mm in fails), overlap still reported, a custom gap kept by push and named in the issue, listing and Remove, assembly ↔ part, a loose assembly's own parts, ungroup, the right-click menu, and opening a file with broken rules.

**v1.2.0, 25 Nov 2026** (150 browser checks in 13 suites, plus 63 checks under Node, all passing on build `604b7638a957`, 14.96 MB). Built from six real STEP files the user found slow (217 parts, about 22 MB in total), timed in the sandbox: 4 cores, headless Chromium with a software GPU.

| On those six files | 1.1 | 1.2 |
|---|---|---|
| Import, start to last file in | 17.1 s | 7.5 s |
| Until the bodies are built | 41.3 s | 9.7 s |
| Main thread blocked (long tasks) | 12.4 s | 2.5 s |
| Body back after a drag | 10–12 s | 1.1–1.7 s |
| Organic body | fell back to a pebble | organic |

*Moving a part inside an assembly*

- A click in the view picks one part, even inside an assembly, and dragging it moves only that part.
- Double-click picks the part's assembly; another double-click the next one out (levels with the same parts are skipped). The inspector shows the part's path (*Drive unit › Motor assy*) and a click on a level picks it. The right-click menu has *Select* assembly. Box select picks parts, not whole assemblies.
- A part moved on its own while the rest of its rigid unit stays put is marked (`Part.moved`, a token shared by the parts moved together in one change). It is tagged *moved* in the list.
- Checks: marked parts form their own unit with the parts that share their token, so their gaps to the rest of the assembly are checked, and parts moved together (a sub-assembly) still aren't checked among themselves. Push still treats the whole rigid assembly as one block, so a part moved inside it never pushes its own assembly.
- Grouping or ungrouping to the top level clears the mark. Undo restores it with the move.

*Import*

- **The mesh tolerance is worked out in mm whatever unit the file uses.** The file's length unit (an SI prefix, or a conversion-based unit such as INCH) scales the size taken from the VERTEX_POINTs and the placement origins. A file in metres used to mesh 1000 times too finely: a structure part took 38 s; its slowest piece now takes about 3.5 s.
- **While files come in, bodies are drafts** (`importing` signal). One full build runs after the last file is in.
- **Edge lines are built in 8 ms slices** after a part appears, and shared between copies of a mesh.

*Generated bodies*

- The distance field and the blend look up nearby parts in a uniform grid (CSR arrays), with the same results as the full loop. A full correction stops when it stalls and runs up to 30 passes at output resolution, so large assemblies converge instead of falling back to a pebble.
- Separate islands are joined along a minimum spanning tree of Voronoi-adjacent islands (nearest-cell sweeps, then Kruskal), and each bridge is blended only inside its own box. 753 parts used to take over 2 minutes here; they take 4.5 s.
- **Hollow organic and pebble bodies** are written as the outer surface plus its inward offset as a cavity, checked with BRepCheck. A boolean cut of a B-spline by its own offset was unreliable: in 1.1 it could give an invalid shell, or nothing. Every shelled result is checked for a plausible volume, and kept solid with a note if it fails.

*Live checks*

- The gap between two meshes uses a pruned triangle-to-triangle search over the BVH (boxes nearer than the best so far first). Crossing is found with a dual-BVH traversal. Two 40k-triangle parts are measured in about 5 ms. The results match a brute-force search to 0.004 mm.

*Tests*

- `tests/m12.test.mjs`: drafts while importing, no stall over 1.5 s, moving one part, checks after the move, undo, picking the assembly (path and double-click), box select.
- `tests/checks.node.ts`: gaps against brute force, crossing, speed. `split.node.ts`: the size follows the file's unit (metres ×1000, inches ×25.4).
- m6 holds the STEP reader's jobs for 3 s in the Cancel check, because the reader is now fast enough to finish before Cancel is pressed.

## 8. Verification

- **Dimension accuracy**: unit tests check each primitive and Fit to contents against hand-calculated values, to 0.01 mm.
- **STEP round trip**: export, re-import with OpenCascade, then compare part count, names, bounding boxes (to 0.01 mm) and volumes (to 0.1%). Also open a sample in at least one CAD tool (Onshape, Fusion or SolidWorks).
- **Fit checks**: seeded cases for touching, 0.1 mm gaps, rotated parts and keep-out intrusion, with live and exact results agreeing within the tessellation tolerance.
- **Browser tests** (Playwright, already in `tooling/`): real mouse orbit, zoom and drag; hide and isolate; undo; variant duplication; save/reopen identity; offline open with the network blocked; narrow layout screenshots.
- **Performance budget**: 60 parts or 1.5 M triangles orbit at 60 fps or better on an M-series Mac; live checks stay under 16 ms per drag frame; a 50 MB STEP imports with progress shown.

## 9. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Large STEP files are slow or memory-heavy in the browser | Run in the worker with progress and cancel; adjustable tessellation quality; warn above about 100 MB |
| Converting an STL to a STEP solid makes huge, faceted files | Keep STL parts as meshes in 3MF, STL and GLB. In STEP, include them as faceted solids only up to about 50k triangles, otherwise warn and offer to export them separately. |
| Shell or fillet operations fail on extreme L/U parameters | Validate parameters before building; fall back to an unfilleted solid with a visible notice |
| Live (mesh) and exact (solid) gaps disagree slightly | Label which method produced each figure; exact check is required before export |
| OpenCascade is licensed LGPL-2.1 | Keep it an unmodified, separate embedded module and include its license notice in the About panel. Check with Legal before any distribution outside DoorDash. |
| File size if tooling grows | Budget of 15 MB HTML; check the size on every build |

## 10. Not in version 1

- Mates or constraints between parts.
- Automatic packing optimization.
- Openings, split lines, bosses and draft on bodies.
- Drawings.
- Multi-user editing or cloud storage.
- Exact mass properties. Since v1.1 the design review estimates mass and centre of mass from typical densities. A density per part would be a small addition later.

## 11. Resolved questions (23 Nov 2026)

1. **Up axis**: Z.
2. **Defaults**: 3 mm wall thickness and 3 mm clearance.
3. **Theme**: light.
4. **Name**: Design Packaging Studio.
5. **Location**: its own folder, `Trolley/outputs/design-packaging-studio/`.

## 12. Building

The source is in `src/`. The built tool is the single file `dist/Design_Packaging_Studio.html`, which opens offline in Chrome, Edge or Safari.

```
npm install
npm run build          # writes dist/Design_Packaging_Studio.html and dist/BUILD.json (stable)
npm run build:next     # writes dist/next/Design_Packaging_Studio_next.html (preview, its own saved data)
npm run check          # TypeScript
npm test               # the checks under Node, then browser suites m0–m11 (Playwright)
npm run test:cad       # OpenCascade, design review, STEP splitting and mesh distance checks under Node
npm run test:browser   # only the browser suites (DPS_CHANNEL=stable tests the stable file)
```

- `tests/gen-fixtures.ts` writes the nested and stress STEP fixtures: `node tests/run-cad.mjs tests/gen-fixtures.ts`.

- Each suite writes `tests/output/RESULTS_*.json` and screenshots.
- `DPS_DEBUG=1 npm run build` makes an unminified build for profiling.
- The enclosure engine also has a Node stress check, `tests/enclosure.stress.ts`. Its first lines say how to run it.
