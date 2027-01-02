# MR. E

Musical identity site for MR. E — Elliot Roth, BIOFORM operator.

**Live:** [https://thatmre.com](https://thatmre.com)

The site is one static page (`index.html`), published by Netlify from the repository root. `netlify.toml` sets security headers and sends every path to `index.html`.

## How the page works

- **The mask is the music selector.** The mask turns and nods towards the cursor. Drag or flick it (or use the arrows in the deck at the bottom) and it snaps to the next face, with each persona's name riding round under its face. Each face has its own [Strudel](https://strudel.cc) pattern: Ego is ska-punk, Agape is psytrance, Justice is the convergence, Discernment is drum and bass. Scrolling into a section turns the mask to that section's face.
- **The code is the backdrop.** The pattern's code sits behind the page. While it plays, each note lights up the piece of code it came from, and the canvas draws a piano roll of the same pattern. **Code** in the deck brings the code to the front. **Strudel** opens the pattern in the Strudel editor.
- **Presets** live in the `presets` object in the script at the bottom of `index.html`. Edit the code strings there.
- **Handsy** has its own section that links to the instrument at https://handsy-music.netlify.app.
- **Photography** in `assets/` is licensed stock and archival imagery used as atmosphere. It does not depict Mr. E's own shows, gear, or persona. CC BY credits are in the footer. Social cards use `assets/og.jpg` (1200×630).

Sound starts only after a visitor presses Play. Drum samples are fetched from the `tidalcycles/dirt-samples` repository on GitHub at that point; synth sounds need no network.

## The mask model (Blender)

The mask is a 3D model built by script, in `blender/`:

| Path | What |
|---|---|
| `blender/faces/*.svg` | Source linework for the four faces |
| `blender/extract_faces.py` | Flattens the SVGs to `blender/faces.json` |
| `blender/build_tetrad.py` | Builds the head, wraps each face onto one side, writes `blender/tetrad.blend`, renders the turntable |
| `blender/make_sprite.py` | Packs the 72 rendered frames into `assets/tetrad-turntable.webp` |
| `blender/tetrad.blend` | The built scene. Open it in Blender 5 and render (Cycles) |

To change a face, edit its SVG, then:

```bash
pip install bpy svgelements pillow
```

```bash
python blender/extract_faces.py
```

```bash
python blender/build_tetrad.py --render /tmp/tetrad-frames
```

```bash
python blender/make_sprite.py /tmp/tetrad-frames
```

`build_tetrad.py` also runs inside the Blender app: `blender -b -P blender/build_tetrad.py -- --render /tmp/tetrad-frames`.

## Third-party code

`vendor/strudel-web-1.4.0/` is an unmodified copy of [`@strudel/web`](https://www.npmjs.com/package/@strudel/web) 1.4.0, licensed AGPL-3.0-or-later (its `LICENSE` is in that folder; source at https://codeberg.org/uzu/strudel). The rest of this repository is MIT.

## Preview locally

```bash
python3 -m http.server 8080
```

Then open [http://localhost:8080](http://localhost:8080).
