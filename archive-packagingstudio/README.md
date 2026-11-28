# Design Packaging Studio

Design Packaging Studio sizes an outer body (a housing or enclosure) around a product's components and checks that everything fits with the clearance you need. It ships as one offline HTML file that runs in Chrome, Edge or Safari. Nothing is uploaded.

![Design review in the light theme](docs/screenshots/review-light.png)

## What it does

- **Components**: generated shapes, your own STEP and STL files (several at once), or standard parts from step.parts. STEP sub-assemblies keep their tree.
- **Arrange**: a move and rotate handle with snapping and typed values. **Push** keeps every pair at least the clearance apart. A click picks one part, even inside an assembly; a double-click picks the assembly.
- **Bodies**:
  - **Box** is a rounded cuboid, cylinder, sphere or cone.
  - **Shrink wrap** is drawn tight over the parts like a film: straight runs, few curves.
  - **Organic** follows the parts, including the real shape of imported meshes.
  - **Pebble** is one soft form.
  - Each can be solid or hollow, fitted to the parts or sized by hand.
- **Checks**: live clearance, wall and keep-out checks, plus an exact check with OpenCascade before export. Set a custom gap between chosen parts, or let them touch.
- **Section**: cut the view with a plane at any angle. Drag it with the same handle you use on parts, or type its distance along the axis and its tilt about the other two. Every cut part is hatched, and parts next to each other get different patterns.
- **Design review**: industrial-design notes per config on form, use and making, with one-click fixes, estimated mass and tip angle.
- **Configs and Compare**: alternative layouts (configurations) side by side, each with its own clearance. Gaps and contacts are set between parts, with no mates to maintain.
- **Share**: copy the view to the clipboard as a picture (Ctrl/Cmd + C), a PNG of every config from the same view, and a PDF study report with a summary and a page per config.
- **Export**: a STEP assembly (AP214/AP242, B-spline bodies, the assembly tree), 3MF, STL, GLB and a CSV/JSON report.
- **Home page and example**: click the logo for a tour of the five things the studio is for, each shown with pictures of the studio. The phone example (10 parts in three configs) opens in one click.
- **Themes**: Auto, Light and Dark. Every text meets WCAG AA in both themes.

| | |
|---|---|
| ![Several files importing](docs/screenshots/import-panel.png) | ![Deleting an assembly, with a preview of the refitted body](docs/screenshots/assembly-delete-preview.png) |
| ![Organic body option](docs/screenshots/organic-body.png) | ![Dark theme](docs/screenshots/review-dark.png) |
| ![Home page](docs/screenshots/home.png) | ![Shrink wrap body around the phone example](docs/screenshots/shrink-wrap.png) |
| ![A section across the phone, each cut part hatched](docs/screenshots/section-hatch.png) | ![The phone cut across X in the dark theme](docs/screenshots/section-dark.png) |
| ![Snapshot of the view](docs/screenshots/snapshot.png) | |

## Use it

Open `dist/Design_Packaging_Studio.html` in Chrome, Edge or Safari. That's all; there's no install or server. Your work is saved in the browser as you go, and **Ctrl/Cmd + S** saves a `.dps` project file. Earlier versions are in `releases/`.

The user guide is in [docs/GUIDE.md](docs/GUIDE.md).

## Build from source

You need Node 20 or newer.

```sh
npm install
npm run build          # dist/Design_Packaging_Studio.html (stable channel)
npm run build:next     # dist/next/Design_Packaging_Studio_next.html (preview channel, its own saved data)
npm run check          # TypeScript
```

The build is a single esbuild bundle. It includes the two OpenCascade WebAssembly modules (gzipped and base64-encoded), the web workers and the home page's GIFs and pictures, so the output is about 18 MB. `sh build/hero-gif.sh <recording>` makes the hero GIF from a screen recording (it needs ffmpeg and gifsicle). `node build/capture-home.mjs <dir>` takes the home page's pictures of the studio from the preview build (with Playwright's Chromium), and `python3 build/home-assets.py <dir>` turns them into `src/assets/home/` (it needs Pillow, ffmpeg and pdftoppm).

## Tests

```sh
npx playwright install chromium
npm run test:cad                      # under Node: CAD solids, design review, STEP splitting, mesh distances, live gaps, pair rules, sub-assemblies, shrink wrap, PDF report, section plane and hatch patterns
npm run build:next && npm run test:browser   # 20 browser suites, m0–m19
DPS_CHANNEL=stable npm run test:browser      # the same suites against the stable file
```

- Each browser suite writes `tests/output/RESULTS_*.json` and screenshots.
- The STEP fixtures are in `tests/fixtures/`. `node tests/run-cad.mjs tests/gen-fixtures.ts` writes them again.
- On v1.9.0: 222 browser checks and 170 checks under Node pass.

## Layout

```
src/
  assets/     the home page's hero GIF and its pictures of the studio (home/)
  app/        model, store, layout and push, body fitting, enclosure engine, design review, mesh distance grids
  cad/        OpenCascade workers: STEP import (occt-import-js), solids and STEP export (replicad), STEP splitting
  checks/     live fit checks (three-mesh-bvh)
  io/         import queue, STL, .dps files, exports, PDF writer and study report
  shapes/     generated shapes and imported meshes
  ui/         Preact UI
  viewport/   three.js view, handles, view cube, section plane and hatched cut faces
build/        build script (esbuild, icons, workers, embedded wasm)
tests/        Playwright suites (m0–m19), Node checks, fixtures
docs/         user guide, build plan and screenshots
dist/         the current build
releases/     earlier builds
```

[docs/PLAN.md](docs/PLAN.md) has the design decisions and progress notes. [CHANGELOG.md](CHANGELOG.md) has the release history.

## Licence

This is an internal DoorDash tool, and it has no open-source licence. Check with Legal before you publish it or share it outside DoorDash.

The third-party software it includes is listed in [NOTICE.md](NOTICE.md). That includes OpenCascade, under LGPL-2.1, which is included unmodified as separate WebAssembly modules.

## Publish to GitHub

The folder is ready to become a repository. The `.gitignore` leaves out `node_modules` and test output. For example, with the GitHub CLI and a private repository:

```sh
git init -b main
git add .
git commit -m "Design Packaging Studio v1.9.0"
gh repo create packaging-studio --private --source . --push
```

The built HTML files are 15–18 MB each, which is well under GitHub's 100 MB file limit. You can also attach the files in `releases/` to GitHub releases instead of committing them.
