# Credits

The clothes in the online demo (`demo/`) and the images in `docs/images/` are **not real products**, and the person in the try-on images is **not a real person**. The garment photos, the sample photos of the recognition demo (`demo/scans/`) and the full-body photo were generated locally with FLUX.2 [klein] 4B (Apache-2.0) from text prompts, without naming any brand. The garment photos were then run through Cabine itself: detected, cut out, named and redrawn as product shots; the recognition demo replays what Cabine found in the sample photos, and the try-on images were made by the app's own try-on.

## Fonts

All fonts are licensed under the [SIL Open Font License 1.1](https://openfontlicense.org) and self-hosted from the `@fontsource` packages:

- [Bodoni Moda](https://github.com/indestructible-type/Bodoni): wordmark and app icon
- [Jost](https://github.com/indestructible-type/Jost): Latin text and numbers
- [Noto Sans TC](https://github.com/notofonts/noto-cjk): Chinese text

Test photos in `testdata/` list their sources in `testdata/real/SOURCES.json` and `testdata/pile/SOURCES.json`; `testdata/web/` holds Unsplash-licensed photos mirrored on Wikimedia Commons.
