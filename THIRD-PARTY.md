# Third-party notices

Phone Pen's own source is licensed under the terms in `LICENSE`. Parts of it (the submission interceptor, the build guards and several tests) were adapted in December 2026 from the Drawing Pad plugin of LearnHarness 0.9.2, Copyright (C) the LearnHarness contributors, AGPL-3.0-only: <https://github.com/amosblomqvist/learnharness/tree/main/plugins/drawing-pad>.

The built package also contains these components. Their license texts are in `assets/licenses/` in the package (`third-party-licenses/` in the repository; RemoteDraw's is copied from its npm packages at build time).

| Component | Version | License | Where | License text |
| --- | --- | --- | --- | --- |
| `@remotedraw/elements` | 0.5.0 | MIT | `assets/remotedraw/` (copied unchanged from the published package) | `assets/licenses/remotedraw-LICENSE` |
| `@remotedraw/server`, `@remotedraw/client` | 0.5.0 | MIT | bundled into `backend.cjs` | `assets/licenses/remotedraw-LICENSE` |
| `@remotedraw/protocol`, `@remotedraw/geometry` | 0.5.0 | MIT | dependencies of the packages above, same copyright holder and license text; none of their code is in `backend.cjs`, parts may be inside `@remotedraw/elements` | `assets/licenses/remotedraw-LICENSE` |
| React, React DOM, scheduler | 19.2.6 / 19.2.6 / 0.27.0 | MIT | bundled inside `@remotedraw/elements`: `assets/remotedraw/chunks/` (notice in `chunk-O5RWI3CK.js.LEGAL.txt`) | `assets/licenses/react-LICENSE` (the three packages share one text) |
| qrcode | 1.5.4 | MIT | bundled inside `@remotedraw/elements`: `assets/remotedraw/chunks/qrcode-esm-2HT2DXT5.js` | `assets/licenses/qrcode-LICENSE` |
| dijkstrajs | 1.0.3 | MIT | bundled inside qrcode, same file | `assets/licenses/dijkstrajs-LICENSE.md` |

The four RemoteDraw packages share one license text (identical files); the build fails if that stops being true.

The manifest names the Lucide icon `smartphone`; the icon itself is drawn by LearnHarness and is not part of this package.
