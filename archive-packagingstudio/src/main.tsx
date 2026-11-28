import {render} from 'preact';
import {App} from './ui/App';
import {LOGO_SVG} from './ui/logoMark';

// The favicon: the app's mark (blocks coming together).
const icon = document.createElement('link');
icon.rel = 'icon';
icon.type = 'image/svg+xml';
icon.href = 'data:image/svg+xml,' + encodeURIComponent(LOGO_SVG);
document.head.append(icon);

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

const root = document.getElementById('app')!;
if (webglAvailable()) {
  render(<App />, root);
} else {
  root.innerHTML = '<div class="fatal"><h1>3D graphics are turned off</h1><p>Design Packaging Studio needs WebGL. Turn on hardware acceleration in your browser settings, then reload this file.</p></div>';
}
