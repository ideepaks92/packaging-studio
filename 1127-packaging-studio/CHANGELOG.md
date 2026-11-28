# Changelog

## 1.9.0 (27 Nov 2026)

**Section distance and tilt**

- The bar under the view now shows **Distance**: where the plane sits along the axis it cuts across. For a cut across Y it's the plane's Y, in mm or inches.
- **Tilt** has two angle fields, one for each of the other axes, in the axis colours. 0° is square to the cut axis, so tilting a Y cut 30° about X is typing 30. Before, the panel showed Rx −90 for a plain cut.
- Tilting turns the plane about its pivot, so the distance stays put.
- Letting go of the handle puts the cursor in the field that changed, as it does after moving a part: **Distance** after the blue arrow, the tilt you turned after a ring. Type a number and press Enter.
- The readout next to the handle shows the same distance and tilts.

**Open-SmartWatch example removed**

- It's gone from the start screen, the *Project* menu, the home page and the About box. The start screen has five cards: three on top and two centred below.
- If the watch is the project open in your browser when you update, it shows without its parts. Opening any other project clears it.
- The file is 17.7 MB.

## 1.8.0 (27 Nov 2026)

**Section tools**

- A section can now be a plane at any angle. *Cut across X, Y or Z* (or **X**) starts one square to that axis, through the middle of the model, and removes the half facing you.
- You can move it along its normal with the slider, by typing an offset, or by dragging the move handle's blue arrow.
- You can turn it with the same rings you use on a part, or by typing Rx, Ry and Rz.
- The in-plane arrows slide the plane's pivot. Snap, the readout and Esc work as they do for parts.
- With no part picked, the handle is on the section. Picking a part takes the handle; **Handle** gives it back.
- **Hatch** draws each cut face hatched, like a section on a drawing:
  - Every part the plane cuts gets its own pattern, in its own colour.
  - Parts next to each other always get different patterns.
  - Bodies get a faint, wide hatch behind the parts.
  - Turn it off for a plain cut. The setting is kept.
- The half the plane removes can no longer be picked by mistake.
- Snapshots and copied views include the hatch.
- The file is 17.8 MB.

## 1.7.0 (26 Nov 2026)

**Open-SmartWatch example**

- A second example, made from real CAD: the Open-SmartWatch (an open-source smartwatch by Paul's 3D Things and contributors) from its own STEP files. The watch core (board and round display), the round LiPo, the 0.36 mm spacer and four side buttons sit as in the watch's sleek case, the buttons pointing out along their radii. Clearance 0.3 mm and wall 1.2 mm, for a printed case.
- The spacer and the buttons touch the board, so those pairs are set to *Can touch*, with no mates.
- Three configs: *Sleek stack* (as built, every check passes), *Bigger battery* (a 5 mm cell added as a cylinder in the LiPo's place; the body grows by 1.3 mm) and *No spacer* (the battery 0.1 mm under the board: one issue).
- The files are inside the studio (99 KB), so the example opens offline, saves to `.dps` with its files, and exports the real solids to STEP.
- Open it from a new start screen card (the phone example has a card now too), *Project › Open the Open-SmartWatch example*, or the home page: a card with a picture of the watch in the *Bring your own CAD* section, and a button at the foot.

**Checks**

- The *Clearance* row and the warning signs in the parts list no longer count pairs of imported parts whose boxes are close but whose real shapes the live checks found clear. (The watch showed "4 pairs under 0.3 mm" from the angled buttons' boxes.)
- The exact check measures parts imported from STEP on their original solids instead of faceted copies of their meshes: exact, and for the watch 2.9 s instead of 55 s. Each STEP file is read once for the check and the export.

**Other**

- Opening a project frames the view on it straight away.
- Bodies under 0.1 L show their volume in mL on the body type bar.
- The file is 17.8 MB.

## 1.6.0 (26 Nov 2026)

**Scroll zoom**

- A mouse-wheel notch now zooms about 13 % towards the pointer instead of 5 %, and glides over a few frames. A trackpad swipe or pinch follows the fingers at once. Zooming keeps up with orbiting.

**Configs**

- Variants are now called configs (configurations) everywhere you read them: the bar at the bottom, tab names (Config A, Config B…), Compare, Export (*PNG of every config*), the inspector, Review, snapshots, the CSV and the study report.
- Older projects open as before. Names the studio gave them (Variant A, Variant copy) become Config A, Config copy; names you typed are kept. Project files and the JSON report are unchanged.

**Home page**

- Five numbered value points under the hero, each with its own section and pictures of the studio itself:
  1. Bring your own CAD and run the study in configs, setting clearances and contacts between parts instead of mates (the *Clearance between these* panel and the config bar).
  2. Add shapes on the go, as keep-outs or stand-ins for parts with no CAD yet (the *Add shape* menu, sizes and keep-out).
  3. Pull parts from the built-in catalog (the *Import* menu).
  4. See what the packaging could look like: an animation of the phone example in the isometric view, switching between box, shrink wrap, organic and pebble, with each body's volume beside it.
  5. Export the body as STEP with every part, and a report of every config (the Export dialog and two report pages).
- The live figures, the clearance close-up, the config pictures and the comparison table are still made from the phone example as the page opens. It is ready in about 3.4 s here.
- The file is 17.7 MB, up from 16.9 MB.

## 1.5.1 (26 Nov 2026)

**Home page**

- The hero is now a screen recording of the studio at work: moving parts of the phone example while its shrink wrap body follows, then switching views, variants and body types.
- It's a GIF inside the file (1.6 MB, a 25 s loop at twice the speed of the recording), so it plays as soon as the home page opens, with nothing to fetch. It shows in about 0.2 s here.
- A button in its corner pauses it on the current frame and plays it again. With *reduce motion* set on the computer, it starts paused.
- The figures that sat over the old picture (components, shrink wrap volume, checks, variants) are now in a row under the recording.
- The file is 16.9 MB, up from 14.8 MB.

## 1.5.0 (26 Nov 2026)

**New body type: Shrink wrap**

- Drawn tight over the components like a film: straight runs from part to part, large rounded corners and few changes of curvature. It is cleaner than Organic and much smaller than the box.
- It bridges gaps and shallow pockets, and steps in only where a hollow is wider than twice its *Span* (4–80 mm, 24 by default). More span gives flatter faces and a little more volume.
- It is the fourth option in the body type switch, next to Box, Organic and Pebble. It exports to STEP as a true B-spline surface and can be hollow.
- Phone example: 0.117 L, 38 % smaller than the box (organic 0.119 L, pebble 0.132 L).

**Pictures of the view**

- **Snapshot** in the view bar previews exactly what you get: the view as it is at that instant, at twice the screen resolution, without the selection or the move handle.
- **Copy to clipboard**, or **Ctrl/Cmd + C** in the view, puts it on the clipboard, ready to paste. **Download PNG** saves it.
- **Every variant** saves the same view of each variant as one PNG each, in a ZIP.
- Optional caption strip (project, variant, view, size, date), axes, floor grid, and a white or transparent background.

**Study report (PDF)**

- *Project › Download study report*, or *Study report (PDF)* in Export.
- A summary page names the smallest body that passes every check and compares the variants and their outer volumes. Then each variant gets a page with its picture (from the view on screen), key figures and issues.

**Home page and phone example**

- New logo and favicon: blocks coming together. Click the logo for the home page.
- The home page shows what the studio does with pictures and figures made from a 10-part phone example, never from your project.
- *Try the phone example* (also in the Project menu) opens the phone in three variants, one with a clearance issue. Undo goes back to your project.

**Other changes**

- The body type switch fits four options. In narrow views it drops the label first, then the figures (still in the tooltips), then the eyes.

## 1.4.1 (26 Nov 2026)

**Fixes**

- Organic bodies no longer show thin sheets or fins inside them. Where parts left a narrow slot open to the outside, the surface could fold into it. Slots narrower than twice the blend are now filled. Every body is also checked for folds, and one that folds is rebuilt more loosely.
- Against organic and pebble walls, the live check now allows for the 0.05 mm their mesh can sit inside the true surface. The sample's organic body no longer shows a 2.98 mm wall issue.

**Views**

- **Iso** (7) is now a true isometric view, with the three axes at the same scale.
- New **Dimetric** view (8): width and height at the same scale, depth at half (ISO 5456-3).
- The view bar now has a clear choice between **Perspective** and **Orthographic** (O still switches). The choice is kept for next time.

## 1.4.0 (25 Nov 2026)

**Make your own sub-assemblies**

- Select two or more parts, right-click one (in the view or the parts list) and choose **Make sub-assembly**, or press Ctrl/Cmd + G. They move together from then on. The name field opens so you can name it straight away.
- Whole sub-assemblies can be picked too, which nests them in the new one. It goes inside the assembly the parts shared, if any.
- **Add to** puts selected parts into a sub-assembly picked with them. **Take out of** makes a part, or a nested sub-assembly, loose again. Each step is one undo.

**Parts that may touch: drag through, let go flush**

- Parts set to *Can touch* no longer push each other apart while you drag, so you can bring them together. Before, push still kept them apart by their bounding boxes.
- Let go with a part inside one it may touch, and it backs out to the nearest face along X, Y or Z, using the real shapes and without turning. A message says which part, which way and how far.
- Hold Alt while dragging to leave it inside (still reported as an overlap).

## 1.3.0 (25 Nov 2026)

**Clearance between chosen parts**

- Select two or more parts or assemblies, then choose *Clearance between these* in the inspector or the right-click menu: **Default** (each part's own clearance), **Custom** (a gap in mm, smaller or larger), or **Can touch** (flush is fine; going into each other is still an overlap).
- Push, the live checks and the exact check all keep the gap. A larger gap pushes the parts apart at once.
- An assembly counts as every part in it, including parts added later. A gap set on a part wins over its assembly's. One loose assembly on its own sets the gap between its own parts.
- A part's inspector lists the gaps set to it, with Remove. Issues say when a gap was set ("need 8, set between them").
- Gaps are saved with the project, follow ungroup and merge, and are listed in the JSON report.

**Fixes**

- The exact check no longer reports gaps between parts of an assembly that moves as one (the live checks already skipped them).

## 1.2.0 (25 Nov 2026)

**Moving a part inside an assembly**

- A click in the view now picks one part, even inside an assembly. Dragging it moves only that part.
- To move the whole assembly: double-click a part (again for the next assembly out), click the assembly in the parts list, or click its name in the inspector's new path (*Drive unit › Motor assy*). The right-click menu has *Select* assembly too.
- Box select picks the parts in the box, not their whole assemblies.
- A part moved on its own is tagged *moved*, and its gaps to the rest of its assembly are checked from then on. Parts moved together (a sub-assembly) are still not checked against each other. Push still moves the assembly as one block.

**Speed** (six real STEP files, 217 parts, about 22 MB)

- Import: 17.1 s → 7.5 s. Bodies ready: 41.3 s → 9.7 s. Page blocked: 12.4 s → 2.5 s. Body back after a drag: 10–12 s → 1.1–1.7 s.
- STEP files in metres (or inches) are meshed at the right fineness. Before, a file in metres was meshed 1000 times too finely.
- Bodies stay drafts while files import and are built at full quality once, at the end.
- Edge lines are built in small slices after a part appears.
- Generated bodies look up nearby parts in a grid, stop correcting when they stall, and join separate islands along a spanning tree. Large assemblies now get an organic body instead of falling back to a pebble. 753 parts: over 2 minutes → 4.5 s.
- Live gap checks between meshes use a pruned triangle search: two 40k-triangle parts in about 5 ms.

**Fixes**

- Hollow organic and pebble bodies export as a valid shell (outer surface plus its inward offset). In 1.1 the shell could be invalid or empty.

## 1.1.0 (25 Nov 2026)

**Assemblies and selection**

- STEP sub-assemblies keep the file's tree: nested assemblies in the parts list, and one ×N row for a repeated part.
- In the view, the first click picks the top assembly and each further click goes one level in. Double-click or Alt-click picks a single part.
- An assembly moves as one, and the gaps inside it are not reported. *Move parts separately* frees its parts.
- Group and Ungroup (Ctrl/Cmd + G, Ctrl/Cmd + Shift + G), and Merge into one part.
- In the parts list, Ctrl/Cmd-click toggles a part, Shift-click selects a range, and Ctrl/Cmd + A selects all components.
- Delete removes every selected part at once. Pointing at Delete previews the refitted body. Undo is in the message that follows.
- STEP and GLB exports keep the assembly tree.

**Import**

- Several STEP and STL files at once, picked or dropped, with one options sheet for all of them.
- A progress panel with a row per file (stage, progress, time left, Cancel, Retry). It doesn't block the app.
- Up to three STEP readers run side by side. The wasm is compiled once, so each reader starts in about 0.3 s.
- A big STEP file on its own is shared out between the readers. A 10 MB, 480-part file reads 2.6× faster.
- Copies of a part share one mesh. Cache writes are batched, and the work yields to the page so it stays responsive.

**Bodies**

- Organic and Pebble bodies follow the real shape of imported meshes, through a distance grid per mesh, not their bounding box. A body around an imported cylinder comes out within about 4 % of one around the drawn shape. Built around its box, it was 22 % bigger.

**Design review**

- A Review tab with industrial-design notes on form, use and making, worst first.
- Each note can show its parts, apply its fix (one undo), try the fix as a new variant, or be set aside.
- Estimated mass and tip-over angle.
- A review column in Compare, and the open notes in the JSON report.

**Look**

- A cleaner, Apple-like interface: glass panels, segmented controls, side tabs and a compact dimensions card.
- Auto, Light and Dark themes. Every text meets WCAG AA, and the two themes are matched for legibility.

## 1.0.1 (24 Nov 2026)

- Fixed the freeze with large STEP assemblies. The live fit check went from 6.5 s to about 2.5 ms per run, and drags stay responsive with about 1,100 imported parts.

## 1.0.0 (24 Nov 2026)

- First release, with milestones M0–M6:
  - generated shapes, handles and push
  - fitted Box, Organic and Pebble bodies
  - STEP and STL import and the step.parts library
  - clearance levels and keep-outs, live and exact checks
  - variants and Compare
  - exports, a start screen, the dark theme, a narrow layout and accessibility
