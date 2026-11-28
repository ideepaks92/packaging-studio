"""Turns the raw studio captures (build/capture-home.mjs) into the home page's pictures in
src/assets/home/: WebP stills at twice their shown size, two
report pages, and bodies.gif, the four body types in turn with a short cross-fade between them.

Usage: python3 build/home-assets.py <capture dir>     Needs Pillow (with WebP), ffmpeg and pdftoppm.
"""
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image

SRC = os.path.abspath(sys.argv[1])
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'home')
os.makedirs(OUT, exist_ok=True)

STILLS = {  # capture → asset
    'pair.png': 'pair.webp',
    'configs.png': 'configs.webp',
    'addshape.png': 'addshape.webp',
    'sec-dimensions.png': 'dims.webp',
    'sec-keep-out.png': 'keepout.webp',
    'import.png': 'import.webp',
    'export.png': 'export.webp',
}


def save(im, name, quality=86):
    path = os.path.join(OUT, name)
    im.save(path, 'WEBP', quality=quality, method=6)
    print(f'{name:16} {im.width}×{im.height}  {os.path.getsize(path) / 1024:.0f} KB')


for src, dst in STILLS.items():
    im = Image.open(os.path.join(SRC, src))
    save(im if im.mode == 'RGBA' else im.convert('RGB'), dst)

# Report: the summary page and the page of the config with an issue.
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['pdftoppm', '-r', '110', '-png', os.path.join(SRC, 'report.pdf'), os.path.join(tmp, 'p')], check=True)
    pages = sorted(f for f in os.listdir(tmp) if f.endswith('.png'))
    for n, f in (('report-1.webp', pages[0]), ('report-2.webp', pages[-1])):
        save(Image.open(os.path.join(tmp, f)).convert('RGB'), n, quality=82)

# Body types: each held, then a cross-fade to the next, shown at the size it was on screen.
KINDS = ['box', 'wrap', 'organic', 'pebble']
HOLD, FADE, STEPS = 1.6, 0.3, 4
UI = [(0, 0, 590, 66), (8, 70, 272, 286)]  # the type bar and the size card, at 1×
frames = []
for k in KINDS:
    im = Image.open(os.path.join(SRC, f'body-{k}.png')).convert('RGB')
    frames.append(im.resize((im.width // 2, im.height // 2), Image.LANCZOS))
with tempfile.TemporaryDirectory() as tmp:
    seq = []
    for i, im in enumerate(frames):
        nxt = frames[(i + 1) % len(frames)]
        seq.append((im, HOLD))
        for s in range(1, STEPS + 1):
            # Only the model fades: the type bar and the size card switch at once (their text moves).
            f = Image.blend(im, nxt, s / (STEPS + 1))
            for r in UI:
                f.paste(nxt.crop(r), r[:2])
            seq.append((f, FADE / STEPS))
    lines = []
    for j, (im, d) in enumerate(seq):
        p = os.path.join(tmp, f'f{j:03}.png')
        im.save(p)
        lines += [f"file '{p}'", f'duration {d:.3f}']
    lines.append(f"file '{os.path.join(tmp, 'f000.png')}'")
    listing = os.path.join(tmp, 'list.txt')
    with open(listing, 'w') as f:
        f.write('\n'.join(lines) + '\n')
    gif = os.path.join(OUT, 'bodies.gif')
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listing, '-vf',
                    'split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
                    '-loop', '0', '-y', gif], check=True)
    if shutil.which('gifsicle'):
        subprocess.run(['gifsicle', '-O3', '--lossy=30', '-b', gif], check=True)
    print(f'bodies.gif       {frames[0].width}×{frames[0].height}  {os.path.getsize(gif) / 1024:.0f} KB, {len(seq)} frames')
