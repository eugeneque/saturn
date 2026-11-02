# Approved companion artwork

Source of identity: the user's approved eight-character sheet (blue bookmark, orange listener, lilac cloud, green owl, coral link, yellow focus, green sprout, plum ink).

These PNGs were prepared using the built-in imagegen tool. They are actual RGBA cutouts, not vector approximations. Runtime atlas unpacking keeps the original color pixels and silhouettes; it removes neighboring sprite fragments and transparent padding only.

- neutral.png: eight neutral characters, original order.
- blink.png: registered closed-eye variants.
- cube.png / cube-blink.png: the common soft cube, open and closed eyes.

Production prompts:

1. Extract the eight approved characters without redesign. Preserve silhouettes, proportions, stubby feet, ear, arm, leaves, face, colors, soft matte tactile material and lighting. Remove background, numbers and external shadows. Transparent 4×2 atlas, original order, complete bodies.
2. Registered blink edit: change only pupils into closed curved eyelids. Preserve canvas, character positions, scale, material, shapes, colors and mouths. Transparent background.
3. Soft rounded periwinkle cube, clearly visible narrow right and top faces, matte tactile material, raised cream oval eyes, navy pupils, small smile. No limbs, accessories or background. Same style as the approved family.
4. Cube blink edit: change only pupils into closed curved eyelids; preserve everything else and transparency.

The live notch now uses procedural SceneKit geometry in `Companion3D.swift`. The original artwork is retained as an identity reference and legacy resource, not used as animation frames. Each rig has independent eyes/pupils, articulated arms and character-specific details, matte lighting, and six motion states: idle breathing, pointer curiosity, signature gesture, click recoil, celebration, and sleep. Signature gestures also appear periodically while idle. Existing activity/music signals drive the rig; pointer tracking uses the notch's existing local mouse coordinates.

The timeline drives rendering at 60 Hz (15 Hz asleep, 4 Hz with Reduce Motion). There is no independent continuous SceneKit loop. Reduce Motion suppresses gaze, gestures, recoil and morph movement. Exported previews use the same geometry and animation equations as the live view.
