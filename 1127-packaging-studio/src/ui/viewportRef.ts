// The one 3D view, for panels that need to move the camera or take a snapshot.
import type {Viewport} from '../viewport/Viewport';

export const vpRef: {current: Viewport | null} = {current: null};
