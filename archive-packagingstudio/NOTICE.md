# Third-party software

The built HTML file includes these packages. Their licence texts come with each package in `node_modules` after `npm install`. The OpenCascade licence text is also embedded in the app, under *Project › About and licences*.

| Package | Version | Licence | Used for |
|---|---|---|---|
| preact | 10.29.8 | MIT | UI |
| @preact/signals | 2.11.4 | MIT | state |
| three | 0.170.0 | MIT | 3D view |
| three-mesh-bvh | 0.9.1 | MIT | live distance checks |
| fflate | 0.8.2 | MIT | ZIP (.dps, export bundles) and gzip |
| replicad | 1.2.1 | MIT | exact solids, STEP export |
| replicad-opencascadejs | 1.2.1 | LGPL-2.1 (OpenCascade Technology, with its exception) | OpenCascade WebAssembly for replicad |
| occt-import-js | 0.0.23 | LGPL-2.1 (OpenCascade Technology) | STEP import |
| @tabler/icons | 3.52.0 | MIT | icons (only the ones used are inlined) |

The parts library loads models from step.parts at run time (MIT; some models carry their own licence). Nothing from it is bundled.

The OpenCascade modules are included unmodified, as separate WebAssembly binaries inside the page. They can be replaced by rebuilding with other versions of `replicad-opencascadejs` and `occt-import-js`.

Development tools that are not shipped: esbuild (MIT), TypeScript (Apache-2.0), Playwright (Apache-2.0) and @types/three (MIT).
