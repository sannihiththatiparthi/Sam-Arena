# Optional local music stems

Sam-Arena synthesizes **all** SFX and the full metal / industrial soundtrack at
runtime with the Web Audio API, so this folder can stay empty. Nothing here is
required for the game to build, run, or sound complete.

If you want to replace the procedural score with your own looped tracks (only
audio you created or have the rights to use), drop the files in this folder and
add a `manifest.json`:

```json
{
  "lobby": "lobby.mp3",
  "wave": "wave.mp3",
  "surge": "surge.mp3",
  "boss": "boss.mp3"
}
```

## How it works

- On the first user gesture the AudioManager requests `/audio/manifest.json`.
- Every mode listed in the manifest (`lobby`, `wave`, `surge`, `boss`) is
  fetched from `/audio/<value>`, decoded, and looped through the music bus.
- A mode with a loaded stem plays that stem instead of the procedural
  pattern; modes without a stem keep using the built-in synthesizer, so you
  can ship just one track or none at all.
- Missing manifest, 404s, or undecodable files are ignored silently.
- Stems obey the Music volume slider and the global mute toggle, and switch
  with the Director's intensity states (`lobby` in menus, `wave` in normal
  combat, `surge` in high-pressure hordes, `boss` during boss fights).
- The optional `manifest.json` may use any filenames you like, including
  subfolders such as `"stems/wave.ogg"`.

All tracks should loop cleanly and be mixed around -14 LUFS; the music bus
already runs a compressor and applies the user's music volume on top.
