# Games made in Godot, Unity or plain HTML

This page is about Godot 4 and Unity 6 first. For a web page with a canvas, go to [Web pages](#web-pages).

Gremlin can play platformers without changing them. It makes a private copy of your project, starts it several times without a window, presses the buttons a player would press, and reads where the player ends up. Your project is only read, never written to.

## Setting it up

Put a small file called `gremlin.json` next to your project:

```json
{
  "engine": "godot",
  "levels": ["res://levels/level_1.tscn", "res://levels/level_2.tscn"]
}
```

```
node src/cli.js test path/to/gremlin.json
```

Gremlin works out the rest by trying things, see [How it finds out what is what](#how-it-finds-out-what-is-what). The report says what it found, under "What Gremlin is reading". If something there is wrong or missing, add it. What you write here always counts. These are all the settings:

| Key | What it is |
|---|---|
| `engine` | `godot`, `unity` or `web` |
| `project` | Folder of the project, if it is not where `gremlin.json` is |
| `name` | Name for the report |
| `levels` | Scenes to test, in order |
| `keys` | Which buttons move the player: `left`, `right`, `up`, `down`, `jump`, and up to two others in `extra`, such as `["dash"]`. In Godot these are input actions, keys written as `key:A`, or gamepad buttons written as `joy:0`. In Unity they are keys, such as `a` or `space`. `pause` is only used to check that the game really stands still. Gremlin guesses it, or you can give it, such as `"escape"`. |
| `player`, `goal` | Where they are in the scene: node path or group in Godot, object name, path or tag in Unity |
| `health`, `score`, `lives` | Where the game keeps them |
| `won`, `lost` | Something that is true when the level is won or lost. A level without any goal is only explored, and everything that needs a way to finish is skipped. Without these, touching the goal or moving on to another level counts as winning. |
| `progress` | Something that changes when new places open up |
| `things` | What objects are, if Gremlin does not find it out by itself: `{ "sweeper.gd": "hazard", "Relic": "item" }`. A name can be that of a script, an object (with or without its number), a group or tag, or a path in the scene. It can be `goal`, `hazard`, `enemy` (can be beaten by landing on it), `item`, `key`, `checkpoint`, `spring` or `nothing`. |
| `learn` | `false` skips trying things out first, and goes by names only. It saves 5 to 30 seconds per level. |
| `unitsPerMeter` | How big a meter is in your game. Guessed from the size of the player. |
| `ticksPerSecond` | Godot only: how many physics steps per second. Leave it out to use the project's own number. Another number shows whether the game depends on it. |
| `enginePath` | Where the engine is installed, if Gremlin cannot find it |

`health`, `score`, `lives`, `won`, `lost` and `progress` are read from the running game:

- **Godot:** any expression. `player`, `scene`, `goal` and your autoloads are available, such as `GameState.lives` or `player.position.y < -20`.
- **Unity:** a path to a field or property, with one comparison if you need it, such as `GameManager.Instance.lives`, `player.Health.current` or `GameManager.Instance.lives <= 0`.

## How it finds out what is what

Every game has its own names, so Gremlin tries things first. All of this happens in the private copy, before each level is tested. Names are only used for what this does not settle, and to choose between two that fit equally well.

1. **Buttons and player.** If the buttons that sound right move the player as they should, those are the ones. Otherwise it presses every button of the project and sees what moves. What goes one way with one button and the other way with another is the player. What makes it go up is the jump button, and what stops time is the pause button.
2. **Touching things.** It puts the player on up to three of every kind of thing that notices the player (the same script with the same settings counts as one kind), and compares every number and yes/no in your scripts with how they would have been otherwise.
3. **Health and lives.** A number that goes down when something is touched, runs out after a while, and is full again after that is the health. What goes down by one at that moment, and stays down, are the lives.
4. **What it is.** It takes health or starts the level again: a hazard. It goes away and a number goes up: something to collect. It goes away and something solid opens or moves: a key. Another scene opens: the goal. The player wakes up there after dying: a checkpoint. It throws the player up higher than a jump: a spring. It hurts, but is gone after landing on it: an enemy.

It does not understand things that need a button press, such as a lever, or that need another thing first. For those it still looks at names and at what the script does.

### Correcting it

```
node src/cli.js names path/to/gremlin.json
```

This shows which buttons, values and objects Gremlin recognized, and what it is not sure about:

```
  health      GameState.health
  hazard      thorns  (7x in level 1, 2, 3, 5, such as "Hazards/Thorns1")
  item        stamp  (83x in level 1, 2, 3, 4, 5, such as "Stamps/Stamp1")

Not sure about these. If you know the code, say what they are:

  ?  sweeper/Arm  (2x in level 4, 5, such as "Hazards/Sweeper1/Arm"): touching it does nothing that Gremlin understands
```

Put only what is wrong or missing in `gremlin.json`:

```json
{ "engine": "godot", "levels": ["res://levels/level_1.tscn"], "things": { "sweeper/Arm": "hazard" } }
```

The whole map is also saved as `review/names.json`. If you are an AI agent and have read the code, do this once for every new game: it takes a minute and makes everything after it better.

## What works

- 3D and 2D platformers where the player moves with direction buttons and a jump button, and up to two more, such as a dash
- Ladders, moving and crumbling platforms, keys and doors, checkpoints, health and lives, and enemies you jump on
- Godot: `CharacterBody` and `RigidBody` players, tile maps, grid maps and CSG shapes
- Hazards, checkpoints, springs, coins and other items, whatever they are called
- Bells, levers and the like, if their script remembers in a yes/no value that they were touched. Up to six in a level.
- Things the game makes while it runs, such as falling drops or the shots of a turret
- Unity: `CharacterController`, `Rigidbody` and `Rigidbody2D` players, tile maps, and both the old and the new input system

## What does not work yet

- Aiming, attacking, mouse look, and menus. Start each level directly, not from the title screen.
- Games that use the clock or real randomness for things that matter. The same buttons must always give the same result.
- Unity: scripts that write `UnityEngine.Time` or `UnityEngine.Input` in full, and compiled plugins that read them. Those keep using the real clock and keyboard.
- How hard a long climb is, with five or more button presses in one go. People watch and adapt, but Gremlin can only repeat the same moments, so it does not judge those.
- Hidden hazards in 3D games are only found if walls are solid boxes and the camera is an ordinary perspective one. Unity runs without a window, so Gremlin assumes a 16:9 screen there.

## Web pages

This is for 2D platformers written in plain JavaScript that draw on a canvas. There is nothing to install, and no browser is started. Point Gremlin at the page or at its folder:

```
node src/cli.js test my-game/index.html
```

The page runs inside Node with a pretend screen, clock and keyboard, about a thousand times faster than normal. A web page has no scenes or node names to go by, so Gremlin finds things out by trying: which variable moves when it presses a button is the player, whatever stops the player is solid, whatever disappears when touched is an item, and whatever takes health away is a hazard. It also finds the title screen, the list of levels and the way to open each one.

Check the lines under "What Gremlin is reading". If something is wrong, add a `gremlin.json` next to the page with `"engine": "web"` and only the settings you need. Settings that say *code* take a piece of JavaScript that can use every variable in your scripts, such as `game.player` or `level.spikes`.

| Key | What it is |
|---|---|
| `page` | The HTML file, if it is not `index.html` |
| `keys` | As above, with the browser's names: `ArrowLeft`, `KeyA`, `Space` |
| `start` | How to get past the title screen: a list of keys, such as `["Enter"]`, or code |
| `levels`, `load` | The number of levels, and the code that opens level `n`, where the first level is 1, such as `startLevel(n - 1)` |
| `player` | Code for the object with the player's position |
| `playerSize`, `playerAnchor` | `[width, height]` in pixels, and which point of the player the position is: `[0, 0]` for the top left corner, `[0.5, 1]` for the middle of the feet |
| `solid`, `hazards`, `items`, `keyItems`, `checkpoints`, `springs`, `enemies`, `goal` | Code for the objects of each kind, if Gremlin takes them for something else. `ignore` leaves objects out. |
| `health`, `lives`, `score`, `won`, `lost`, `progress` | Code, as for Godot |
| `unitsPerMeter` | Pixels per meter. Guessed from the size of the player. |
| `window` | `[width, height]` of the pretend browser window, normally `[1280, 720]` |

What does not work yet on web pages:

- WebGL and 3D, and games drawn with HTML elements instead of a canvas
- Libraries loaded from the internet, such as Phaser from a CDN. Gremlin never goes online.
- Mouse and touch controls, except for clicking "Start"
- An endless loop with `await` in it as the main loop. Gremlin warns about that. `requestAnimationFrame`, timers and ordinary promises are fine.

## How it stays exact

Gremlin saves the whole scene at thousands of moments and returns to them. Any problem it finds is then played once more from the very start of the level, with no saved moments. If it does not happen again, it is left out of the report.

Some moments cannot be saved, for example while a Godot script waits for a signal of its own. Gremlin notices, and reaches those moments by replaying from the last one it could save. That is slower but just as exact.

In Godot, a few calls in the private copy's scripts are swapped for Gremlin's own: `create_timer`, `create_tween`, `queue_free`, `is_queued_for_deletion`, `is_instance_valid` and changing to another scene. They do the same job, but Gremlin can save the timers and tweens, and nodes that are deleted wait on a shelf so they can come back. Random numbers come out the same in every attempt. Every attempt also gets a fresh physics world, because Godot's old one remembers earlier attempts and decides ties by them.

On a web page, every script is rewritten while it loads, so that Gremlin can reach all of its variables, also those inside functions and classes. It saves and restores those together with the clock, the timers and the random numbers.

In Unity, the private copy gets its own `Time`, `Input`, `PlayerPrefs` and coroutines. They have the same names as Unity's, so your scripts use them without being changed. The one exception is `Start`, `OnTrigger...` and `OnCollision...` methods that wait: the copy turns those into ordinary coroutines.

## Connecting another engine

Any engine will do if it can run one step at a time without a window. Write a small program inside it (the "bridge") that connects to a local port and answers one line of JSON at a time. `src/engines/godot/bridge.gd` and `src/engines/unity/Gremlin/GremlinBridge.cs` are complete examples.

1. **Hello.** The bridge loads the level and sends `{ "info": { ... } }`, or `{ "error": "..." }`.

   | In `info` | What it is |
   |---|---|
   | `tps` | Steps per second |
   | `flat` | `true` for 2D |
   | `radius`, `height`, `round` | Size of the player, and whether its sides are round |
   | `bottom` | Height below which the player should have died |
   | `goal` | `{ x, y, z }`, or `null` |
   | `boxes` | Solid things: `{ id, key, kind, exact, moving, solid, opaque, x, y, z, w, h, d }`, from the lowest corner. Ids start at 1. `exact` is `false` if the real shape is not a box. `thin` is `true` for a platform that the player can jump up through. `opaque` is `true` if it hides what is behind it. A `kind` of `crumble` falls away after the player stands on it. |
   | `things` | Things to collect: `{ id, use, kind, x, y, z }`, where `use` is `key`, `switch`, `score` or `enemy` (something that can be beaten) |
   | `marks` | Optional. Hazards and checkpoints: `{ id, use, kind, moving, x, y, z, w, h, d }`, where `use` is `hazard`, `checkpoint` or `spring` (throws the player up) |
   | `maxHealth` | Optional. The most health the player should ever have, or `null` |
   | `start` | One tick, as below |
   | `level`, `player`, `sees` | Texts for the report |

2. **A tick** is a list: `[x, y, z, on, health, score, gone, status, woke, progress, hurtBy, away]`.
   - `x, y, z`: middle of the player's feet, in meters, with `y` up
   - `on`: id of the box the player stands on, 0 in the air, -1 for something else
   - `gone`: ids of collected things, and `away`: ids of solid things and hazards that are missing or switched off right now. Both look like `"3,7,"`.
   - `status`: `playing`, `won` or `lost`
   - `woke`: 1 if the player was just moved back to a checkpoint, 2 if the level started again

3. **`{ "do": "run", "from": 0, "acts": [[3, 20], [1003, 5]], "save": { "20": 1 }, "rest": 0, "film": true }`** goes back to saved moment `from` (0 is the start), then holds each button set for that many ticks. Add 1000 to a button set to let go of everything first. The numbers refer to the `buttons` list in the setup. Save the moments listed in `save`. If the player is in the air at the end, keep going for up to `rest` ticks. With `film`, add `[[boxId, x, y, z], ...]` for moving things to each tick, or `[boxId, x, y, z, w, h, d]` if the size changes too. Moving marks go in there too, with 10000 added to their id, and texts on the screen as `[-2, [[name, text], ...]]`. The camera goes in as `[-1, x, y, z, forwardX, forwardY, forwardZ, upX, upY, upZ, degreesWide, degreesHigh]` in 3D, and as `[-4, left, bottom, right, top]` in 2D. With `"looks": [ids]`, also add `[-3, [[id, number], ...]]`: a number for each of these things that changes whenever anything about it looks or sounds different.
   Answer: `{ "ok": { "ticks": [...], "saved": { "20": 5 }, "loose": [], "errors": [["message", "file:line"]] } }`. List a saved moment in `loose` if it could not be saved completely. If moment `from` cannot be put back any more, answer `{ "ok": { "stale": true } }`, and Gremlin gets there another way.

4. **`{ "do": "tries", "to": "k1|7", "list": [{ "from": 5, "acts": [...], "skip": 0 }] }`** plays each one, and answers `{ "ok": [1, 0, ...] }`: did the player reach box 7 (after `progress` and collected keys, before the `|`) or `goal` without being hurt? Use -1 if moment `from` cannot be put back any more.

5. **`{ "do": "diary", "from": 0, "acts": [...], "stop": true, "follow": false }`** plays from the start and keeps going after the level is won or lost. Answer: `{ "ok": { "diary": [[tick, scene, loads, health, lives, score], ...], "ticks": 900, "errors": [] } }`, with one line each time something in it changes. `loads` counts how often a scene was loaded. With `stop`, end soon after another scene appears. With `follow`, take over the player of the next level when it appears, and add `steps`: `[[tick, x, y, z], ...]`. With `signs`, add `[[loads, [[name, text], ...]], ...]`: the texts and icons on the screen 45 ticks after each time a level is loaded.

6. **Experiments** (`look` and `try`, see [REVIEW.md](REVIEW.md)) are a `diary` with more in it. All coordinates in this part are the game's own, not meters.
   - `"buttons": [["p"], ["d", "space"]]`: use this list instead of the one in the setup, for this job only
   - `"pokes": [[30, { "place": [x, y, z], "set": { "Game.lives": 1 }, "call": ["die()"] }]]`: after tick 30, put the player's feet somewhere, change values, or call something. If that fails, add `"trouble": "why"` to the answer.
   - `"watch": ["@feet", "@scene", "@timeScale", "player.speed"]`: add `"watched"` to the answer, with one list of values for every tick. A value that cannot be read is a text that begins with `??`.
   - Three more things to watch: `@eye` (where the camera is, or `null` in 2D), `@hidden` (what is between the camera and the player), and `@pose` (what the character looks like: `{ "numbers": [...], "words": "..." }`, with places, turns and colors of its parts in `numbers` and the pictures they show in `words`; facing left or right must not matter).
   - `"view": { "turn": 90, "tilt": 30, "zoom": 0.5 }` together with `shots`, only in 3D: move the camera around the middle of the player for the picture only, and put it back before the game goes on.
   - In the description, `plain: true` marks objects that have nothing but a name and a place. Settings that only show from some distance are numbers of their own: `eye` ([near, far] of a camera, with `current` for the one in use), `shadow` (how far shadows go), `sticky` (particles that move along with their object), and for pictures `fade` ([invisible at, solid at]) and `through` (drawn in front of everything).
   - `"shots": [30, 45], "album": "folder"`: take a picture after each of these ticks. This only comes when the program was started for drawing (`draw` in the setup). Add `"pictures"` to the answer: `[[tick, file, feet, head], ...]`, with the places of the player's feet and head on the picture, or `null`. A file is a PNG, or `.rgb`: width and height as four bytes each, then three bytes per pixel, line by line from the bottom.
   - `"describe": true`: add `"described"` to the answer, a list of all objects at the end: `{ path, name, at, local, localTurn, player, tag, layer, off, turn, scale, body, more, text, signals, shapes: [{ type, trigger, off, min, max }], looks: [{ type, picture, color, off, min, max }], scripts: [{ script, values }], tiles: { left, top, cell, kinds, rows } }`. Leave out what an object does not have.
   - Always add `"unit"`: how many of the game's units are one meter. Add the tick to each error: `["message", "file:line", 31]`.

7. **`{ "do": "quit" }`** ends the program.

To check whether the game plays the same on a faster screen, Gremlin also starts the program with more frames per second than ticks (`fps` in the Unity setup, `--fixed-fps` in Godot). An engine that can do this exports `fast` in its `launch.js`.
