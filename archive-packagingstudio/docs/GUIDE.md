# Design Packaging Studio: user guide

Version 1.5.1. Design Packaging Studio sizes an outer body (a housing or enclosure) around the components of a product and checks that everything fits with the clearance you need. It is one HTML file, `Design_Packaging_Studio.html`, that runs offline in Chrome, Edge or Safari. Nothing is uploaded. Only the parts library needs a network connection.

Units are millimetres, Z is up and the front faces −Y. The defaults are a 3 mm wall and 3 mm clearance.

## 1. Start a study

Open the file. An empty project shows the start screen, which offers:

- **Open project**: a `.dps` file you saved earlier.
- **Import STEP or STL**: your own CAD parts. You can also drop the file on the view.
- **Parts library**: standard parts from step.parts.
- **Sample project**: a small device with ten parts.
- **Phone example**: a phone in ten parts (display, battery, logic board, two cameras, sensors, charging coil, haptic motor, speaker, USB-C port) in three configs, one with a clearance issue. Open it from the home page or the Project menu. Undo goes back to your project.
- **Add a shape**: a cuboid, cylinder, sphere or L-shape.
- **Recent projects**: the projects you saved or opened lately. One click reopens one.

**Home page.** Click the logo at the top left for a tour of what the studio does. It opens with a short recording of the studio at work (the button in its corner pauses it; with *reduce motion* set on your computer it starts paused), then the five things the studio is for, each with a section of its own: your CAD in configs with clearances instead of mates, shapes added on the go, the parts catalog, the four body types (an animation switches between them) and the export of the body and the report. The pictures of the studio's panels show the phone example; the figures, the clearance close-up and the config pictures are made from it as the page opens, never from your project. Esc or **Open the studio** brings you back.

Your work is saved in the browser as you go, and it comes back when you reopen the file. To keep a copy, or to send one to someone else, save a `.dps` file with **Ctrl/Cmd + S**.

## 2. Add your components

**Generated shapes** (*Add shape*): cube, cuboid, cylinder, sphere, cone, L-shape and U-shape.

- Each one has its own size fields in the inspector on the right.
- Number fields take sums such as `120-2*3`. ↑/↓ steps the value, with Shift for ×10 and Alt for ×0.1.
- Rename a part with F2 or a double-click on its name.

**Your own files** (*Import › STEP or STL file*, or drop files on the view). You can pick or drop several files at once.

- One options sheet covers all the files. Leave a file out with its **×**.
- **STL** has no units, so the sheet asks for them: mm, inches or metres.
- **STEP** can come in as a *sub-assembly*. That makes one part per solid and keeps the file's names, colours and assembly tree. It can also come in as *one part*, with all the solids joined.
- **Placement**: *Beside the others* puts each file 3 mm clear of everything before it. The other choices are *Keep file origin*, *Centre at origin* and *On the floor*.
- **Role**: an imported file can be a component or a body to check against.
- **Progress.** A small panel at the top right of the view shows a row for each file. Each row has its stage, a progress bar and the time left, plus **Cancel** (×) and **Retry**. The panel doesn't block the app, so you can keep working while files come in. Files you drop meanwhile join the queue.
- **Speed.**
  - Up to three STEP files are read at the same time, depending on how many cores and how much memory the computer has.
  - A big STEP file imported on its own is shared out between those readers. On a 10 MB, 480-part file this reads about 2.6 times faster.
  - Copies of the same part share one mesh, which saves memory and storage.
  - The mesh is as fine as the part needs, whatever unit the file uses (a file in metres no longer meshes 1000 times too finely).
  - While files come in, organic and pebble bodies are drafts. They are built at full quality once, after the last file is in.
- Imported geometry is cached in the browser, so the project reopens offline.

**Parts library** (*Import › Parts library*):

- Search about 16,800 standard parts from step.parts, such as screws, connectors, batteries and motors.
- Picking a result shows a 3D preview and its real size. **Add to project** places it clear of your other parts.

## 3. Arrange the parts

Click a part to select it. A handle appears at its centre.

- **Arrows** move the part along X, Y or Z. **Squares** move it in a plane. The **centre dot** moves it in the screen plane.
- **Rings** rotate it: red about X, green about Y, blue about Z.
- A readout shows the position and angle as you drag. A dashed outline and labelled legs show how far the part has moved.
- Snapping is 1 mm and 15°. Hold **Ctrl/Cmd** to move freely, and press **Esc** to cancel a drag.

**Exact values.** When a drag ends, its distance or angle field takes focus. Type a value and press Enter to set that exact distance or angle from where the part started. A click on a handle without dragging opens the same field.

**Push.** While **Push** is on in the toolbar, moving, rotating or resizing a part pushes its neighbours until every pair is at least the clearance apart. Hold **Alt** to move a part without pushing.

**Several parts at once:**

- **Shift-click** in the view adds parts to the selection.
- In the parts list, **Ctrl/Cmd-click** adds or removes a part, and **Shift-click** selects a range of rows.
- **Ctrl/Cmd + A** selects every component.
- Press **B** for box select.
  - Drag left to right to pick parts that are wholly inside the box.
  - Drag right to left to pick parts the box touches.
- The handle then sits at the centre of the group, and the parts move and rotate together.

**Lock** a part (**L**, or the padlock in the parts list) to stop it from being moved or pushed.

**Assemblies.** A STEP sub-assembly keeps its structure in the parts list: the assembly, its sub-assemblies, and one row with **×N** for a part that appears N times.

- **A click in the view picks one part**, even inside an assembly. Drag it and only that part moves; the rest of the assembly stays put.
- **To move the whole assembly**, double-click a part in the view (a second double-click picks the next assembly out), click the assembly's row in the parts list, or click its name in the inspector's path (*Drive unit › Motor assy*). The right-click menu also has **Select** *assembly*.
- Box select picks the parts in the box, not their whole assemblies.
- The gaps inside an assembly aren't reported: its parts were designed together. Once you move a part on its own, it gets a **moved** tag in the list, and its gaps to the rest of its assembly are checked from then on. Parts you moved together (a sub-assembly, say) are still not checked against each other. Undo takes the tag away with the move.
- Push treats an assembly as one block. A part you move inside it never pushes its own assembly.
- To have every part of an assembly move and be checked on its own, turn off **Move as one** in the inspector, or choose **Move parts separately** from the right-click menu.
- **Make your own sub-assembly**: select two or more parts (or whole sub-assemblies), right-click one of them, in the view or the list, and choose **Make sub-assembly** (or press **Ctrl/Cmd + G**). They move together from then on. The new sub-assembly goes inside the assembly the parts shared, if any, and its name field opens so you can type a name; **Esc** keeps *Sub-assembly*.
- **Add to** *sub-assembly*: select a sub-assembly and some other parts, right-click, and choose **Add to** to put the parts in it.
- **Take out of** *sub-assembly*: right-click a part (or a sub-assembly inside another) and choose **Take out of** to make it loose again. A sub-assembly with nothing left in it goes away.
- **Ungroup** (**Ctrl/Cmd + Shift + G**) breaks a sub-assembly up and keeps its parts where they are. Each of these is one undo step.
- **Merge into one part** joins an assembly into a single mesh part.

**Right-click** a part, in the view or the list, for its menu.

**Delete** (**Delete** key, the menu, or the inspector) removes every selected part at once. When you point at a Delete button, the view shows the layout without those parts and the body already refitted. **Undo** in the message that follows brings them back.

Undo and redo cover every change: **Ctrl/Cmd + Z** and **Shift + Ctrl/Cmd + Z**.

## 4. Fit the body

Set a part's role to **Body** in the inspector. The sample starts with one.

**Fit mode**:

- **Fit** wraps the components with their clearance plus the wall, and grows or shrinks as they move.
- **Grow only** never gets smaller.
- **Off** keeps the size you type.

If components stick out of a body you sized by hand, the dimensions card says so, and one click switches the body to Fit.

**Body type.** The switch at the top of the view chooses between four bodies:

- **Box** is a rounded cuboid, cylinder, sphere or cone.
- **Shrink wrap** is drawn tight over the components like a film: straight runs from part to part, large rounded corners, and few changes of curvature. It bridges gaps and shallow pockets, and steps in only where a hollow is wider than twice the *Span* (4–80 mm, 24 by default). More span gives flatter, calmer faces and a little more volume. It is usually much smaller than the box and close to the organic body. In the phone example it is 38 % smaller than the box.
- **Organic** follows each component and blends between them. *Blend* (0–60 mm) smooths the bridges between neighbours. Slots between parts narrower than twice the blend are filled in, so the surface can't fold into them.
- **Pebble** is one smooth, rounded form. *Softness* (0–100 %) makes it rounder.
- Shrink wrap, organic and pebble bodies follow the real shape of imported parts, not just their boxes. A body around an imported cylinder comes out within about 4 % of the same body around a drawn cylinder. In a large assembly, the 40 largest imported parts get this treatment, and the rest use their boxes.

The switch shows each option's volume and how it compares with the box. The eye on an option shows it alongside the others. **Keep** deletes the other options.

**Other body settings:**

- **Solid or hollow**: a hollow body has the wall thickness set in the project.
- **Encloses**: all components, or only the ones you tick.
- **Edge radius** of a box body.

## 5. Clearance and keep-outs

Clearance is the space kept free between components, and between components and the inside of the wall. It can be set at three levels:

1. **Project**: in the inspector when nothing is selected.
2. **Config**: in the Project panel or the Compare table.
3. **Part**: *Own clearance for this part*.

Between two parts the larger clearance applies, unless you set a gap between them.

**Clearance between chosen parts.** Select two or more parts or assemblies (Shift-click in the view, Ctrl/Cmd-click in the list), then choose in the inspector under **Clearance between these**, or from the right-click menu:

- **Default**: each part's own clearance (the hint shows how much that is).
- **Custom**: a gap in mm, smaller or larger than the clearance. A battery can be kept 8 mm from a hot regulator, for example, or a board 0.5 mm from its bracket.
- **Can touch**: the parts may sit flush. Push lets them pass through each other while you drag. When you let go inside the other part, the moved part backs out to the nearest face, along X, Y or Z, without turning, and a message says how far it moved. Hold **Alt** while dragging to leave it inside. If they go into each other, it's still reported as an overlap.

How it applies:

- Push and the live and exact checks keep the gap you set. When you set a larger gap, the other parts are pushed out to it at once (the first one you picked stays put).
- An assembly counts as all the parts in it, including parts you add to it later. With two assemblies selected, the gap applies between every part of one and every part of the other.
- One loose assembly selected on its own sets the gap between its own parts. (Inside an assembly that moves as one, gaps aren't checked until a part is moved on its own.)
- A gap set on a part wins over one set on its assembly. If two equal ones overlap, the newer one wins. Choosing again for a selection replaces the gaps set inside it.
- A part's inspector lists the gaps set to it, with **Remove**. The issues name the gap: "…apart (need 8, set between them)".
- Gaps are saved with the project. Ungrouping an assembly keeps its gaps on the parts that were in it. Merging one moves them to the merged part. Deleting a part drops the gaps that were set only for it.
- Keep-outs still apply between parts that may touch.

**Keep-outs** reserve space around a part, for example for connector access, airflow, a cable bend or a finger reach.

- Use one value all round, or a value per side (+X, −X, +Y, −Y, +Z, −Z).
- The keep-out can be a box or follow the part's own shape (*Follow shape*). Per-side keep-outs are in the part's own frame and turn with it.
- Keep-outs count in fitting, pushing and the checks. They can also be exported as separate bodies.

## 6. Read the results

The **dimensions card**, at the top left of the view, shows:

- the outer size X × Y × Z of the selected body
- its inner size, the number of fit checks passing and the clearance result
- with **Details**: its bounding box, outer and inner volume, the volume of the components, the packing ratio and the closest wall

**Copy** puts the figures on the clipboard. **CSV** downloads them.

**Issues**, at the bottom left, lists every problem live:

- a component too close to the wall, or outside the body
- two components closer than their clearance, or overlapping
- a part inside another part's keep-out

Clicking an issue draws a leader line between the two closest points in the view and labels the gap.

Gaps between shapes with an exact formula (box, cylinder, sphere, cone and rounded box) are measured exactly. Gaps that involve organic bodies or imported meshes are measured on the triangles, to about ±0.05 mm. So a component up to 0.05 mm short of its clearance to an organic or pebble wall isn't listed; the exact check gives the true figure.

The **Clearance** row and the warning signs in the parts list use each part's box while you move, so they answer at once. For an imported part, a box can be much bigger than the part (a button set at an angle, for example). Once the live checks have measured such a pair on the real shapes and found it clear, it's no longer counted there.

**Views and projection.** The view bar has the six standard views plus:

- **Iso** (**7**): isometric, from the front right and above. The three axes are drawn at the same scale. It is also the home view.
- **Dimetric** (**8**): mostly from the front (ISO 5456-3). Width and height are at the same scale and depth at half of it.

Next to them, choose **Perspective** or **Orthographic** (**O** switches between them). Orthographic has no perspective, so parallel edges stay parallel and sizes read the same at any depth. A true isometric or dimetric picture needs Orthographic. The choice is kept for next time.

**Seeing inside:**

- **Section** (**X**, or *Section › Cut across X, Y or Z* on the view bar) cuts the view with a plane. It starts through the middle of the model, square to the axis you chose, and takes away the half facing you. The bar under the view has the section's controls:
  - **Distance**: where the plane is along the axis you cut across, in mm (or inches). For a cut across Y it is the plane's Y. Type a value, or use the slider.
  - **Tilt**: the plane's angle about the other two axes, in degrees. 0° is square to the axis. For a cut across Y the fields are **X** and **Z**: a tilt of 30 about X leans the plane 30° from square. The plane tilts about its pivot, so the distance stays where it is. A tilted plane shows **∠** in place of X, Y or Z.
  - **Handle**: puts the move handle on the plane, as on a part. With no part picked it is there anyway; picking a part takes it, and **Handle** gives it back. Drag the blue arrow to move the plane along its normal, the red and green arrows to slide its pivot along the plane, and the rings to tilt it. Snap, the readout under the handle and **Esc** (puts it back while you drag) work as for parts. As with a part, when you let go the field that changed takes the cursor: after the blue arrow the **Distance**, after a ring the **Tilt** you turned. Type the exact value and press **Enter**; any key that isn't part of a number leaves the field and works as a shortcut.
  - **Flip**: keeps the other half.
  - **Hatch**: shows the cut faces hatched, the way a section is drawn. Each part the plane cuts gets its own pattern in its own colour. Parts next to each other always get different patterns (45° and 135° lines first, then wider lines, cross-hatch and other angles). Bodies get a faint, wide hatch behind the parts, so the wall reads as the body. Turn it off for a plain cut. The setting is kept.
  - The half the plane takes away can't be picked: a click there picks the cut face or what's behind it. Snapshots and copied views show the section and its hatch.
- The **opacity** slider makes bodies more or less see-through.
- **Hide** (**H**), **Isolate** (**I**) and **Show all** (**Alt + H**) work on the selection.

## 7. Design review

The **Review** tab, next to *Properties* at the top of the right panel, gives notes on the current config from an industrial-design point of view. The badge on the tab counts the notes that need attention. The notes are worked out from the shapes and the part names. For example, name a part "USB-C port" or "Display" and it is treated as one.

- **Form**: how it looks. Proportions, edge radius, balance, how full the body is, and the choice of body type.
- **Use**: how it works in the hand and on the table. The display, ports, buttons, lights and speakers relative to the faces, the battery's position, the antenna, the fan, stability (the angle it tips at), grip and weight.
- **Make**: how it is moulded and put together. Wall thickness, inside radii, tight gaps, where the body can split into two shells, draft, and room for screw bosses in the corners.

Each note is marked **Important**, **Consider** or **Idea**, and the most important come first. *What works* lists what is already good. The head of the tab shows the estimated mass and the angle at which the product tips over.

- **Show** selects the parts a note is about.
- A note that has a fix (for example *Bring Display to the front*) has an **Apply** button. One undo reverses the fix.
- **Try as new config** makes the change in a copy, so you can compare the two.
- **×** sets a note aside. The set-aside list at the bottom brings it back.

Masses are estimates from typical densities. The notes are rules of thumb, so treat them as a checklist, not a sign-off.

## 8. Configs and Compare

The tabs at the bottom are configs (configurations): alternative layouts of the same project. Projects made before v1.6 called them variants; their automatic names (Variant A, Variant B…) become Config A, Config B… when opened, and names you typed are kept.

- **+** duplicates the current config.
- The arrows on a tab, or in the Compare table, move the config left or right.
- Each config can have its own clearance.

**Compare** puts every config side by side. It shows the body type, outer and inner size, outer volume, packing, closest wall, issues and the design review (notes by level, mass and tip angle) for each config. You can change a config's clearance from the table. A click on a review cell opens that config's Review tab.

## 9. Export

Press **Export** or **Ctrl/Cmd + E**, then tick the formats you need:

| Format | Contents |
|---|---|
| STEP assembly | One named, coloured solid per part, with the body included, nested in the same assemblies as in the parts list. AP214 by default, or AP242. Shrink wrap, organic and pebble bodies are true B-spline surfaces. Parts imported from STEP are written from their original solids. |
| 3MF | One object per part with names and colours, ready for a slicer. |
| STL | Triangles only. Either one merged file or one file per part. |
| GLB | A lightweight file for viewers, with the assembly tree. |
| Report CSV / JSON | Dimensions, volumes and fit results per config. The JSON also lists every issue, the exact check and the open design-review notes. |
| Study report (PDF) | A summary page (the smallest body that passes every check, a comparison of the configs and their outer volumes), then a page per config with its picture, key figures and issues. |
| PNG of this view | The view exactly as it is on screen, at twice the screen resolution. |
| PNG of every config | The same view of each config, one picture each. |

**The exact check** runs OpenCascade on the real solids and measures every gap. Parts imported from STEP files are measured on their original solids (files over 25 MB on their mesh). *Check and export* runs it before writing the files, and *Exact check only* runs it on its own. The first run takes a few seconds while OpenCascade starts. Each STEP file is read once, for the check and the export. The dialog lists the measured gaps, worst first.

Several formats together download as one ZIP file.

**Pictures of the view.** **Snapshot** in the view bar shows exactly what you will get: the view as it is at that instant (the same orientation, zoom and projection), without the selection or the move handle, at twice the screen resolution.

- **Copy to clipboard** puts it on the clipboard, ready to paste into a slide or a message. **Ctrl/Cmd + C** in the view does the same straight away (when no text is selected). If the browser doesn't allow pictures on the clipboard, the PNG is downloaded instead.
- **Download PNG** saves it.
- **Every config** shows each config in turn from the same view, waits until its body is ready, and saves one PNG each in a ZIP. The view and the config come back afterwards.
- Options (kept for next time): a **caption** strip with the project, config, view, body size and date; the **axes**; the **floor grid**; a **white** or **transparent** background.

**Study report.** *Project › Download study report (PDF)* writes the report described above, with every config pictured from the view on screen. Figures are in the units you show.

## 10. Keyboard and mouse

Press **?** in the app for the full list.

| Action | Keys |
|---|---|
| Orbit / pan / zoom | Left-drag / right-drag or Shift + drag / scroll or pinch. A mouse-wheel notch zooms about 13 % towards the pointer, eased over a few frames; a trackpad follows the fingers. Arrow keys orbit, Shift + arrows pan, + and − zoom. |
| Standard views | 1 Front · 2 Back · 3 Left · 4 Right · 5 Top · 6 Bottom · 7 Isometric · 8 Dimetric |
| Fit all / focus selected | F / Shift + F |
| Perspective or orthographic | O |
| Copy the view as a picture | Ctrl/Cmd + C (no text selected) |
| Select all components | Ctrl/Cmd + A |
| Pick a part / its assembly | Click / double-click (again for the next one out) |
| Make sub-assembly / ungroup | Ctrl/Cmd + G / Ctrl/Cmd + Shift + G |
| Drag without push or snap to a touching face | Hold Alt while dragging |
| Box select | B |
| Lock / hide / isolate / show all | L / H / I / Alt + H |
| Section cut across Z / end it | X |
| Rename / duplicate / delete | F2 / Ctrl/Cmd + D / Delete |
| Open / save / export | Ctrl/Cmd + O / S / E |
| Undo / redo | Ctrl/Cmd + Z / Shift + Ctrl/Cmd + Z |

## 11. Display, screens and accessibility

- **Theme**: **Auto** (the default) follows the computer's light or dark appearance. **Light** and **Dark** fix one. Set it in the Project panel or the Project menu. Every text in both themes meets the WCAG AA contrast level (4.5:1), and the two themes are matched so text reads equally well in either.
- **Units shown**: millimetres or inches. Models are always stored in millimetres.
- **Narrow windows**: at 900 px wide or less, the parts list and the inspector become drawers. Open them with the buttons at the top right. A click on the view closes them.
- **Keyboard**:
  - Menus work with Enter, the arrow keys, Home/End and Esc.
  - Dialogs keep focus inside, close with Esc, and return focus to where it was.
  - Every button and field has an accessible name.

## 12. Limits

- There are no mates or constraints, no automatic packing, and no openings, bosses or draft on bodies. The design review suggests where they would go, but it doesn't model them.
- Push and fitted box bodies use each part's bounding box. The live checks, organic and pebble bodies use the real shapes.
- Gaps involving organic bodies and imported meshes are measured on triangles. Run the exact check before you release a design.
- Parts that may touch can go up to 0.02 mm into each other in the live check before it counts as an overlap (for the tessellation). The exact check allows almost no shared volume (0.01 mm³).
- Letting go of a part inside one it may touch moves it straight out along X, Y or Z only, not diagonally, and only clear of the parts it may touch; push then moves anything else out of the way. If the part was turned on the way in, it stays turned.
- Parts from STL files are exported to STEP as faceted solids.
- An imported part keeps the size of its file: its size fields set its box, not a scaled copy. To try a bigger or smaller part, add a shape in its place.
- OpenCascade is licensed LGPL-2.1 and is included unmodified. Its licence text is under *Project › About and licences*. Check with Legal before you share the tool outside DoorDash.
