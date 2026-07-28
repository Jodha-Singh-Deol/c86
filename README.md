# Nightfall — Zombie Apocalypse Survival

A 3D first-person zombie survival game built with [Three.js](https://threejs.org/). Runs entirely in the browser — no build step, no server-side code. Three.js is vendored locally in `js/vendor/`, so it also works offline.

## Run it

Browsers block ES module imports over `file://`, so serve the folder locally:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` and click **CLICK TO SURVIVE**.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move |
| Mouse | Look |
| Left Click | Fire (hold for full-auto) |
| `R` | Reload |
| `Shift` | Sprint |
| `Space` | Jump |
| `Esc` | Pause |

## Gameplay

- Survive endless escalating waves of zombies in a fenced-off night-time compound.
- Zombies spawn at the perimeter and chase you down; they hit harder and move faster with each wave.
- Ammo and medkit pickups spawn periodically around the map — pick them up by walking over them.
- Health, stamina, ammo, wave, and score are tracked live in the HUD. Die, and you get a run summary with the option to try again.

## Structure

- `index.html` — page shell, HUD markup, import map for Three.js modules.
- `style.css` — HUD, menus, and vignette styling.
- `js/main.js` — game engine: scene/lighting setup, player controller, zombie AI, weapons, waves, pickups, procedural sound effects.
- `js/vendor/three/` — vendored Three.js core + `PointerLockControls`, so the game has no CDN dependency.
