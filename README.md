# Sam-Arena

A multiplayer browser arena game built with TypeScript, HTML, CSS, and a Cloudflare Worker backend for co-op WebSocket routing.

## Features
- Co-op lobby & multiplayer WebSocket sync via Cloudflare Workers
- Larger arena map, bosses, and 13-tier organic enemy roster (14 enemy kinds)
- Instanced VFX optimization
- 5 original procedural weapons, 3 themed acts, and layered Web Audio SFX/music with an original procedural horror-voice ambience layer (no external recordings required)

## Controls
- `WASD` move, `Mouse` aim, `Space` jump, `Shift` sprint, `Q` dash
- `Left Click` fire, `RMB`/`E` hold for alt-fire
- `1`–`5` or mouse wheel switch weapons
- `R` toggles Readability Mode, `V` toggles radio, `F3` toggles the FPS readout
- Sprinting lowers the weapon and opens the camera FOV; pulling the trigger cancels the sprint, eases the FOV back in, and the weapon raises before it can fire. Releasing the trigger lets you sprint again.

## Built With
- TypeScript, HTML, CSS
- Cloudflare Workers (`worker/`)
- Built using AI-assisted development (OpenCode)
