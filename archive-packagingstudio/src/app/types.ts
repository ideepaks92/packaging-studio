// Project data model. All lengths are millimetres; rotations are degrees (XYZ order). Z is up.

export type Vec3 = [number, number, number];

export type ShapeType = 'cube' | 'cuboid' | 'sphere' | 'cylinder' | 'cone' | 'lshape' | 'ushape'
  // Generated bodies: a B-spline surface built around the components (see app/enclosure.ts).
  | 'organic' | 'pebble' | 'wrap'
  // An imported part: its mesh comes from an asset; params x, y, z are its bounding box.
  | 'mesh';

export type Role = 'component' | 'body';

/** How a body follows the components: not at all, fitted tightly, or only ever growing. */
export type FitMode = 'off' | 'fit' | 'grow';

export interface ShapeSpec {
  type: ShapeType;
  params: Record<string, number>;
  /** Mesh shapes: id of the cached asset that holds the triangles. */
  asset?: string;
}

/** Where an imported part came from, kept so its exact geometry can be used for export. */
export type PartSource = StepPartsSource | FileSource;

export interface StepPartsSource {
  kind: 'step.parts';
  id: string;
  name: string;
  category?: string;
  stepUrl: string;
  glbUrl: string;
  pngUrl?: string;
  pageUrl?: string;
  sha256?: string;
  byteSize?: number;
}

/** A STEP or STL file imported from disk. The file itself is kept (IndexedDB and .dps). */
export interface FileSource {
  kind: 'file';
  /** Id of the stored original file. */
  fileId: string;
  fileName: string;
  format: 'step' | 'stl';
  /** STEP sub-assembly: which solid of the file this part is (in file order), and its name there. */
  index?: number;
  /** STEP: the product (shape) this part is an instance of; repeated parts share it and their mesh. */
  proto?: string;
  /** STL: the unit chosen at import (the stored mesh is already scaled to mm). */
  unit?: 'mm' | 'in' | 'm';
  /** Centre of the part's bounds in the file's own coordinates, mm (the mesh is stored centred). */
  center: Vec3;
}

/** Space kept free around a component (connector access, airflow, cable bend, finger reach). */
export interface Keepout {
  /** One offset all round, or one per side (+X, −X, +Y, −Y, +Z, −Z in the part's own frame). */
  mode: 'uniform' | 'sides';
  all: number;
  sides: [number, number, number, number, number, number];
  /** Box around the part's bounds, or an offset of the part's own shape (uniform only). */
  shape: 'box' | 'follow';
}

export interface Part {
  id: string;
  name: string;
  role: Role;
  shape: ShapeSpec;
  position: Vec3;
  rotation: Vec3;
  color: string;
  /** Bodies only. Missing means 'off'. */
  fit?: FitMode;
  /** Bodies generated together as alternatives share a group id until one is kept. */
  group?: string;
  /** Imported parts only. */
  source?: PartSource;
  /** Locked parts can't be moved by hand and are never pushed. */
  locked?: boolean;
  /** Components: clearance to the body wall and to other components; missing = variant/project value. */
  clearance?: number;
  /** Components: space kept free around the part. */
  keepout?: Keepout;
  /** Bodies: hollow (wall shelled inward) or solid. */
  hollow?: boolean;
  /** Bodies: component ids this body encloses; missing = all components. */
  encloses?: string[];
  /** The assembly (group) that directly holds this part; missing = top level. */
  assembly?: string;
  /**
   * Moved on its own inside a rigid assembly (parts moved together share the mark): it still moves
   * with the assembly, but its gaps to the rest of the assembly are now checked (they were designed
   * together until it moved). Parts with the same mark are still not checked among themselves.
   */
  moved?: string;
}

/**
 * A named group of parts: a sub-assembly from a STEP file, or parts grouped by hand. Assemblies
 * nest through `parent`. A rigid assembly (the default) moves and is pushed as one unit, and the
 * gaps between its own parts are not checked: they were designed together.
 */
export interface Assembly {
  id: string;
  name: string;
  /** Holding assembly; missing = top level. */
  parent?: string;
  /** false: the parts move and are pushed one by one, and their gaps are checked. */
  rigid?: boolean;
  /** Imported: the file it came from. */
  fileName?: string;
}

/**
 * The gap to keep between chosen parts, instead of their own clearance. It applies between parts of
 * different groups in `items`; each group lists parts ('p:<id>') and assemblies ('a:<id>': every
 * part in it, at any depth, also ones added later). When several rules cover a pair, the most
 * specific wins (a part over an assembly, a deeper assembly over a shallower one), then the newest.
 */
export interface PairRule {
  id: string;
  items: string[][];
  /** Gap in mm. 0: the parts may touch (an overlap is still reported). */
  gap: number;
}

export interface Variant {
  id: string;
  name: string;
  parts: Part[];
  /** Groups of parts (sub-assemblies), in tree order. */
  assemblies?: Assembly[];
  /** Clearance between chosen parts, oldest first. */
  pairRules?: PairRule[];
  /** Overrides the project clearance in this variant. */
  clearance?: number;
  /** Design-review notes the user has set aside (note ids). */
  reviewDismissed?: string[];
}

export interface Settings {
  units: 'mm';
  upAxis: 'Z';
  /** Default body wall thickness, mm. */
  wall: number;
  /** Default nominal clearance between components and a body's inner wall, mm. */
  clearance: number;
}

export interface Project {
  schema: 1;
  name: string;
  settings: Settings;
  variants: Variant[];
  activeVariantId: string;
}

/** View state that is saved with the project but is not part of undo history. */
export interface ViewState {
  /** Hidden part ids per variant id. */
  hidden: Record<string, string[]>;
}

export type DisplayUnit = 'mm' | 'in';

export const DEFAULT_SETTINGS: Settings = {units: 'mm', upAxis: 'Z', wall: 3, clearance: 3};

/** Tool preferences, saved with the session but not part of the model. */
export interface Prefs {
  /** Push neighbouring components away to keep the clearance while moving or resizing. */
  push: boolean;
  /** Move snap in mm (0 = off). */
  snapMove: number;
  /** Rotate snap in degrees (0 = off). */
  snapRotate: number;
  /** Units for showing figures (the model is always mm). */
  units: DisplayUnit;
  /** Body display opacity, 0–1. */
  bodyOpacity: number;
  /** Light, dark, or follow the system setting. */
  theme: 'light' | 'dark' | 'system';
  /** Show every figure in the dimensions card (otherwise the size and the checks). */
  dimDetails?: boolean;
  /** Hatch the section's cut faces (on unless turned off). */
  sectionHatch?: boolean;
  /** How the view is drawn: with perspective, or orthographic (parallel, no vanishing point). */
  projection?: 'perspective' | 'orthographic';
  /** Snapshot choices: a caption strip, the axes, the floor grid, and the background. */
  snapshot?: SnapshotPrefs;
}

export interface SnapshotPrefs {caption: boolean; axes: boolean; grid: boolean; bg: 'white' | 'transparent'}
export const DEFAULT_SNAPSHOT: SnapshotPrefs = {caption: true, axes: true, grid: false, bg: 'white'};

export const DEFAULT_PREFS: Prefs = {push: true, snapMove: 1, snapRotate: 15, units: 'mm', bodyOpacity: 0.16, theme: 'system'};
