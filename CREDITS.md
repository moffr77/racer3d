# Credits and licences

RACER 3D is a prototype. All third-party assets used to build it are listed here with their source and licence.

## Engine and libraries

| Asset | Source | Licence |
| --- | --- | --- |
| three.js (renderer, loaders, post-processing) | https://github.com/mrdoob/three.js | MIT |
| esbuild (bundler, build-time only) | https://github.com/evanw/esbuild | MIT |

## 3D models

| Asset | Where it is used | Source | Licence |
| --- | --- | --- | --- |
| Player car (`sport_car`) | the car the player drives | the car model shipped with the three.js examples (`examples/models/gltf/ferrari.glb`) | three.js is MIT; the model file itself carries no separate licence statement. The model is used unmodified apart from re-painting and re-scaling, and is referred to in this project only as `sport_car` / `racer`. No manufacturer name, badge or logo is used anywhere in the app, the UI, the file names or the icon. |
| Kenney Car Kit 3.1 | traffic rivals (opponent cars) | https://kenney.nl/assets/car-kit | CC0 1.0 |

## Textures and lighting

| Asset | Source | Licence |
| --- | --- | --- |
| `kloofendal_48d_partly_cloudy` HDRI (downscaled to 1024x512, embedded as a data URI) | https://polyhaven.com/a/kloofendal_48d_partly_cloudy | CC0 1.0 (Poly Haven) |
| Asphalt diffuse / normal / roughness maps (downscaled to 512, embedded as data URIs) | https://polyhaven.com/a/asphalt_02 | CC0 1.0 (Poly Haven) |
| Cairo typeface (arabic + latin subsets, embedded as base64 woff2 in `src/index.html`) | https://fonts.google.com/specimen/Cairo | SIL Open Font License 1.1 |

## Sound

All seven sound effects (engine loop, tyre squeal, impact, countdown, lap, win, UI click) were synthesised locally for this project. No third-party audio is included.

## Code

The game code in `src/` was written for this project.
