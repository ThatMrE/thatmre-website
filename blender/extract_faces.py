"""Flatten blender/faces/*.svg into blender/faces.json for build_tetrad.py.

Run with any Python that has svgelements (pip install svgelements):
    python blender/extract_faces.py

Each face becomes a list of polylines in face coordinates: x to the right,
y up, origin at the centre of the drawing (SVG point 100,130), SVG units.
"""
import json
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path

from svgelements import Circle, Ellipse, Matrix, Path as SvgPath, Polygon, Rect, SimpleLine

HERE = Path(__file__).parent
FACES = ['ego', 'agape', 'discern', 'justice']
CENTRE = (100.0, 130.0)
STEP = 1.5  # sample spacing along a stroke, SVG units


def tag(el):
    return el.tag.split('}')[-1]


def num(el, name, default=0.0):
    return float(el.get(name, default))


def shape_of(el):
    t = tag(el)
    if t == 'path':
        return SvgPath(el.get('d'))
    if t == 'circle':
        return SvgPath(Circle(num(el, 'cx'), num(el, 'cy'), num(el, 'r')))
    if t == 'ellipse':
        return SvgPath(Ellipse(num(el, 'cx'), num(el, 'cy'), num(el, 'rx'), num(el, 'ry')))
    if t == 'line':
        return SvgPath(SimpleLine(num(el, 'x1'), num(el, 'y1'), num(el, 'x2'), num(el, 'y2')))
    if t == 'rect':
        return SvgPath(Rect(num(el, 'x'), num(el, 'y'), num(el, 'width'), num(el, 'height'), num(el, 'rx')))
    if t == 'polygon':
        return SvgPath(Polygon(el.get('points')))
    return None


def sample(path, matrix):
    """Yield (points, closed) for each subpath."""
    for sub in path.as_subpaths():
        sub = SvgPath(sub)
        pts = []
        closed = False
        for seg in sub:
            kind = type(seg).__name__
            if kind == 'Move':
                continue
            if kind == 'Close':
                closed = True
            if seg.start is None or seg.end is None:
                continue
            n = max(1, int(math.ceil(seg.length() / STEP)))
            for i in range(n + 1):
                p = matrix.point_in_matrix_space(seg.point(i / n))
                q = (p.x - CENTRE[0], -(p.y - CENTRE[1]))
                if not pts or math.dist(pts[-1], q) > 1e-6:
                    pts.append(q)
        if len(pts) > 2 and math.dist(pts[0], pts[-1]) < 1e-6:
            pts.pop()
            closed = True
        if len(pts) >= 2:
            yield pts, closed


def clip_half(pts, closed, side):
    """Keep the part of a polyline with x < 0 (side 'left') or x > 0 ('right')."""
    sign = -1.0 if side == 'left' else 1.0
    seq = pts + [pts[0]] if closed else pts
    out, cur = [], []
    for a, b in zip(seq, seq[1:]):
        ia, ib = a[0] * sign >= 0, b[0] * sign >= 0
        if ia and not cur:
            cur.append(a)
        if ia != ib:
            t = a[0] / (a[0] - b[0])
            cur.append((0.0, a[1] + (b[1] - a[1]) * t))
            if ia:
                out.append(cur)
                cur = []
        if ib:
            cur.append(b)
    if len(cur) >= 2:
        out.append(cur)
    return out


def is_light(colour):
    m = re.fullmatch(r'#([0-9a-fA-F]{6})', colour or '')
    return bool(m) and max(int(m.group(1)[i:i + 2], 16) for i in (0, 2, 4)) > 96


def walk(el, matrix, opacity, clip, strokes):
    t = tag(el)
    if t in ('defs', 'clipPath', 'animate'):
        return
    if el.get('transform'):
        matrix = Matrix(el.get('transform')) * matrix
    opacity *= float(el.get('opacity', 1))
    ref = re.search(r'#([\w-]+)', el.get('clip-path', ''))
    if ref:
        clip = 'left' if 'left' in ref.group(1) else 'right'
    shape = shape_of(el)
    if shape is not None:
        stroke, fill = el.get('stroke'), el.get('fill')
        for pts, closed in sample(shape, matrix):
            common = {'opacity': round(opacity, 3)}
            pieces = [(pts, closed)] if clip is None else [(p, False) for p in clip_half(pts, closed, clip)]
            for p, c in pieces:
                p = [[round(x, 2), round(y, 2)] for x, y in p]
                if is_light(stroke):
                    strokes.append({**common, 'points': p, 'closed': c, 'colour': stroke,
                                    'width': float(el.get('stroke-width', 1))})
                if is_light(fill) and c:
                    strokes.append({**common, 'points': p, 'closed': True, 'colour': fill, 'fill': True})
    for child in el:
        walk(child, matrix, opacity, clip, strokes)


def main():
    out = {}
    for face in FACES:
        strokes = []
        walk(ET.parse(HERE / 'faces' / f'{face}.svg').getroot(), Matrix(), 1.0, None, strokes)
        out[face] = strokes
        xs = [p[0] for s in strokes for p in s['points']]
        ys = [p[1] for s in strokes for p in s['points']]
        print(f'{face}: {len(strokes)} strokes, x {min(xs):.0f}..{max(xs):.0f}, y {min(ys):.0f}..{max(ys):.0f}')
    (HERE / 'faces.json').write_text(json.dumps(out, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
