"""Pack the rendered turntable frames into the sprite the site uses.

    python blender/make_sprite.py FRAMES_DIR

Needs Pillow. Reads FRAMES_DIR/tetrad_00.png to tetrad_71.png (from
build_tetrad.py --render) and writes assets/tetrad-turntable.webp as a
12 x 6 grid, frame 0 top left, reading order.
"""
import sys
from pathlib import Path

from PIL import Image

COLS, ROWS = 12, 6
frames_dir = Path(sys.argv[1])
frames = [Image.open(frames_dir / f'tetrad_{i:02d}.png').convert('RGBA') for i in range(COLS * ROWS)]
w, h = frames[0].size
sheet = Image.new('RGBA', (w * COLS, h * ROWS), (0, 0, 0, 0))
for i, frame in enumerate(frames):
    sheet.paste(frame, ((i % COLS) * w, (i // COLS) * h))
out = Path(__file__).resolve().parent.parent / 'assets' / 'tetrad-turntable.webp'
out.parent.mkdir(exist_ok=True)
sheet.save(out, 'WEBP', quality=68, method=6)
print(f'{out} {sheet.size[0]}x{sheet.size[1]} {out.stat().st_size // 1024} KB')
