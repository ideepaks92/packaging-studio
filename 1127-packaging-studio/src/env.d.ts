declare module 'virtual:icons' {
  const icons: Record<string, string>;
  export default icons;
}

declare const __VERSION__: string;
/** Prefix for browser storage: the preview channel keeps its own. */
declare const __STORE_NS__: string;
declare const __MILESTONE__: string;
declare const __BUILT__: string;

declare module 'virtual:enclosure-worker' {
  const source: string;
  export default source;
}

declare module 'virtual:import-worker' {
  const source: string;
  export default source;
}

declare module 'virtual:cad-worker' {
  const source: string;
  export default source;
}

/** A GIF, as a data URL (inlined by the build). */
declare module '*.gif' {
  const url: string;
  export default url;
}

/** A WebP picture, as a data URL (inlined by the build). */
declare module '*.webp' {
  const url: string;
  export default url;
}
