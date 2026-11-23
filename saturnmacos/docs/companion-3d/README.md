# Articulated companion reconstruction

The nine rigs render live in SceneKit. The character sheet in `Resources/Companions` remains the visual reference; the meshes are hand-reconstructed, not the original source models.

The revised bodies use individual continuous silhouette meshes (5,248 vertices each), rounded corners and an inflated surface based on distance to the silhouette. This replaces the first version's stacked spheres, generic arms and flat extruded focus character. Only the appendages present in each reference are added. Eyes have independent pupils, asymmetric placement, and continuous eyelid scaling. Surface shading adds fine grain and matte microstructure.

Motion states: breathing, cursor curiosity, individual signature gesture, click recoil, celebration, sleep. Existing application and music events select these states. The eight-second previews show activity at 3 seconds, a click at 4 seconds, celebration at 5 seconds and sleep at 7 seconds. Pointer motion runs throughout waking poses. Reduced Motion freezes these movements.

`family.png`, `family.gif`, individual GIFs and `compact.png` are exported by the production renderer. Run the built Artifact executable with `--companions <directory>` to export; add `--still` for the poster only.

Validation: `swift test` passes all 11 tests, including independent gaze, click response, sleeping eyelids, reduced motion and character selection. Poster and compact renders were visually inspected. This does not constitute a manual end-to-end check of clicks in the running notch UI.
