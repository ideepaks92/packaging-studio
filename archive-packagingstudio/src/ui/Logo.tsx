import {LOGO_PATHS} from './logoMark';

/** The app's mark: blocks coming together. */
export function Logo({size = 22, class: cls = 'logo'}: {size?: number; class?: string}) {
  return (
    <svg class={cls} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      {LOGO_PATHS.map(([d, f], i) => <path key={i} d={d} fill={f} />)}
    </svg>
  );
}
