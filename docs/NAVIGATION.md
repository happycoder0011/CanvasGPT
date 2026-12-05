# Navigation and interaction model

One camera model for mouse, trackpad and touch. All of the camera/input logic lives in
`client/src/lib/camera.ts` (pure math, unit-tested) and `client/src/lib/cameraController.ts`
(the DOM controller that is attached to the canvas root). Nothing on the canvas ever zooms the browser page.

| Gesture | Result |
|---|---|
| Mouse wheel | Zoom toward the cursor |
| Ctrl/Cmd + wheel, trackpad pinch (incl. Safari gesture events) | Zoom toward the cursor (never page zoom) |
| Trackpad two-finger scroll | Pan |
| Shift + wheel | Pan horizontally |
| Drag empty canvas | Pan (cursor grab / grabbing) |
| Space + drag, or middle-mouse drag (anywhere, even over a node) | Pan |
| Shift + drag on empty canvas | Marquee select (unchanged) |
| Hover a node | `grab` cursor over the whole node body; handles, +, ×, chevron keep their own cursors and never drag |
| Press and move > 4 px on a node (title, body, content) | Select and move it freely in any direction (screen delta ÷ zoom) |
| Single click on a node | Select |
| Double-click, or Enter on the selected node | Edit; Esc (or clicking away) leaves edit mode, a second Esc deselects |
| Arrow keys | Pan (nudges the selection if there is one); Shift = larger step |
| Cmd/Ctrl + `+` / `−` / `0` | Zoom in / out / reset to 100% (animated) |
| Shift+1 / Shift+2 | Fit all / zoom to selection (animated) |
| Bottom-right control | `−`, current %, `+`, fit; the % button resets to 100% |
| Touch: one finger on empty canvas | Pan |
| Touch: two fingers | Pinch zoom + pan |
| Touch: long-press (300 ms) a node, then move | Move the node (moving before the long-press pans the canvas) |

Zoom is clamped to 10 %–400 %. Buttons and shortcuts animate the viewport (skipped under
`prefers-reduced-motion`); wheel/pinch/drag are immediate. The viewport is saved per canvas.
The in-app "Navigation" section (press `?`) lists the same gestures.
