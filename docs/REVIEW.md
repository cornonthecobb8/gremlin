# Reviewing a game as an AI

`gremlin test` only finds the kinds of problems it has a check for. You can find the rest, because you can read the code and ask "what is this for, and what happens if...?" Gremlin then plays the real game to prove you right or wrong. Do both.

This works for Godot, Unity and web games. In all commands, `<game>` is a `gremlin.json`, a project folder or an `index.html`.

## The steps

1. **Look:** `node src/cli.js look <game> --out review` writes `review/look.md`: the code files, a map or a list of solid things for every level, differences that may be mistakes, and every kind of thing with its settings. Read all of it, also the long lists. Many problems are one wrong number.
2. **Take pictures:** `node src/cli.js film <game> --out review` plays the real game and makes sheets of pictures in `review/pictures`: how each level begins, the character in every movement, every kind of thing and what happens when the player touches it, a score with one more digit, what the camera can do, things right in front of the camera, and the way through the level. Open every one of them with your tool for reading images, and go through the questions about pictures below. It takes one or two minutes per level. No window gets in anybody's way.
3. **Check the names** (Godot and Unity): `node src/cli.js names <game> --out review` shows which buttons, values and objects Gremlin recognized by trying things. When you have read the code, put what is wrong or missing in `gremlin.json` under `things`, `health` and so on (see `ENGINES.md`). The developer may want to keep that file.
4. **Test:** start `node src/cli.js test <game> --out review/auto` in the background. It finds what you cannot see by reading, such as jumps that are too tight. A level of a web game takes a minute or two. In Godot and Unity it can be 5 to 25 minutes, so test one level at a time (`--level 2`, each with its own `--out`), two or three side by side, and go on reading meanwhile.
5. **Read all the code**, every file. Do not skim. Go through the questions below for each script, and write down everything that could be wrong, also when you are not sure.
6. **Go through every level** with the second list of questions.
7. **Prove it:** write experiments and run `node src/cli.js try <game> experiments.mjs`. Do this for every suspicion. If an experiment does not show the problem, find out why before you drop it: the experiment may be wrong.
8. **Read the report of step 4.** Check with an experiment what you do not trust. Its findings and yours together are the result.
9. **Go over the code, the levels and the pictures once more** with fresh eyes. What did you assume without checking? Which script, object or number have you said nothing about?

`--out` keeps the result of every experiment file. Report what you proved, and for each one: what the player notices, the cause (file and line, or object and setting), and how you proved it. List suspicions that you could not prove separately.

**Fixing what you found:** after each fix, run `node src/cli.js compare <game> --since HEAD`. It plays the version before and after with the same buttons and shows what else changed for the player. Then run your experiment again: it should say `NOT SEEN` now.

**If the game belongs to somebody else,** talk to the person you work for before anything is sent. Find out first whether that project accepts reports and code made with AI. Many do not, and that is their decision, also when the bug is real. Where it is welcome: one problem at a time, a few plain sentences, how to see it, no more. Say that an AI was involved if anyone asks.

## Questions about the code

**What stays behind?** Follow every variable that changes while playing, above all in objects that survive when a level is loaded (autoloads, singletons, static fields, saved data).
- After dying, restarting, going to the next level, game over, a new game: is it reset when it should be, and kept when it should be?
- Is a loop, coroutine, timer, tween or signal connection started again without stopping the old one?
- Is something left paused, frozen, invulnerable, switched off or slowed down? What if it is interrupted halfway?

**What if it happens twice, or at a bad moment?** Touching two things in the same frame, dying while paused, dying while already dead, getting hurt while finishing, pressing a button very fast or holding it, stepping on again while it is still busy, leaving halfway.

**What about the edges?** Zero, the maximum, one more than the maximum, an empty list, the first and the last level, everything collected, nothing collected, no lives left. Is there a cap where one is needed? Does an error stop the rest of the function?

**Is it the right clock?** Pressing a button must be read once per drawn frame, and movement in the physics step. What changes at 30, 60 or 144 frames per second? Does anything count frames instead of time, or use the real clock, so that it goes on during a pause?

**Does everything agree?** The number on the screen and the real one, the hint text and the button, the sound or warning and the danger, the score that is promised and the one that is given, the condition and its opposite (`<` or `<=`, `and` or `or`).

**Does everything come back?** Platforms, lifts, enemies, keys and doors after the player dies. Can the player get stuck for good?

**Movement:** all directions equally fast? Carried by every moving platform, also when it turns or goes up? Do all jump helpers (late jump, early press, short jump) work together with springs, platforms and conveyor belts?

## Questions about the levels

Work out how high and how far the player can jump from the numbers in the player's script, then check:
- **Every item:** can it be reached? Compare it with the nearest floor.
- **Every gap and step on the way to the goal:** can it be jumped with some room to spare? Is one far harder than the ones around it?
- **Every danger:** can the player see it coming, with this camera, before it is too late? Is there a warning? Is there a safe place and a safe moment? Is the hitbox fair compared with the picture?
- **Every drop:** can the player see where they will land?
- **Every wait:** how long does a platform, lift or door make the player wait at worst?
- **Every solid thing:** does the picture match what is solid? Is something in front of the camera? (Watch `@hidden`: in 3D it is the name of what is between the camera and the player.)
- **Every checkpoint:** is it safe to wake up there? Is there a long stretch without one?
- **Every setting that differs** from other things of its kind, or from the script's own number: is that on purpose?
- **Every reference:** does the lever open the right door? Is something missing? Does every path in the code, such as `$Box/Title`, lead somewhere?

## Questions about the pictures

Say what you see before you say what is wrong: which pose, where the shadow is, what is in front of what. Then compare with the code and with the other pictures.

- **The character:** does every movement have its own animation, and does it go on for as long as the movement does? Look at the last pictures of each row: is a pose frozen while the player still moves or falls? Does it return to normal after a jump, a hit, a death? Does the character face the way it runs? Do the feet touch the ground, or float above it or sink in? Does the speed of the legs fit the speed of the run, also when it is slow (a stick pushed only halfway, a slope, ice)?
- **Everything else that moves:** do coins, enemies and flags animate, and do they go on? Does something jump back at the end of its animation?
- **Near and far:** compare things of the same kind that are near and far away. Is one more see-through than the other, without a shadow, or missing? If a setting could be the reason, change only that one with `m.set(...)`, film the same moment again, and compare.
- **Other views:** look at every picture of the camera being turned, tilted and zoomed. Is something cut open, in the way, or only right from one side? If Gremlin moved the camera itself (the title says so), a problem only counts if a player can look like that.
- **Can it be seen?** Do dangers, items and the goal stand out from the ground and from each other? Is something too dark, too bright, invisible, or the wrong size?
- **In front of the camera:** what happens when something gets between the camera and the player, or very close to the camera? Can the player still be seen? Does it fade, vanish at once, or fill the whole screen? Can you see into the inside of things?
- **Behind and below:** does the background end somewhere? Is there a gap between tiles, or a flickering edge where two things are in the same place?
- **Texts and numbers:** are they inside the screen, readable on this background, not on top of each other, and right for this moment? Is a hint hidden behind something?
- **What the code promises:** go through every line that changes how something looks (animation, color, fading, particles, a shake of the camera, a flash after a hit), and film the moment when it should happen.

The album does not show everything. Film what it leaves out: dying in every way, opening a door, breaking something, collecting the last item, the pause menu, the end of the game. An animation that looks right at 0.2 seconds can be wrong at 2 seconds, so also film long ones.

## Experiments

An experiment file exports one function. `claim(title, experiment)` runs an experiment and prints whether it was proven. Return `true` if you saw the problem, and `false` if you did not. Use `note(...)` for what you measured, so you can judge the result yourself. `measure(title, experiment)` only measures, and says nothing about right or wrong.

```js
export default async ({ level, claim, measure }) => {
  await claim('Restarting from the pause menu leaves the game frozen', async (note) => {
    const L = await level(1);
    const r = await L.start.play('right 0.5, p 0.1, wait 0.3, r 0.1, wait 1, right 1');
    note(r.table(0.5));
    return r.last.timeScale === 0;
  });

  await claim('Hearts go over the maximum', async (note) => {
    const L = await level(3);
    const r = await L.place('Pickups/Heart', -2, 0).play('wait 0.2, right 1', { watch: { max: 'PlayerHealth.maxHealth' } });
    note(r.changes('health'), r.errors);
    return r.last.health > r.last.max;
  });
};
```

An experiment always plays from the start of the level, and takes about a second. Several `claim`s in one file are fine.

**The level** (`await level(1)`; `await level(1, { fps: 144 })` draws 144 pictures per second instead of one per physics step, to see what another screen changes):

| | |
|---|---|
| `L.start` | the moment the level begins |
| `L.place(where, dx, dy, dz)` | the player's feet put at coordinates `[x, y]` or `[x, y, z]`, or at an object by its name or path, plus an offset |
| `await L.reach(where, { near, moves })` | a moment near an object or place that a player can really get to, or `null`. Gremlin explores the level first, which takes longer. `near` is how far away is still fine, in the game's own units (2 meters if you leave it out). `moves` is how long to search (200000). After `null`, `L.closest` says how close it came. |
| `await L.explore(moves)` | `{ spots, items, missed, finished }`: where a player can stand, the items Gremlin never got, and the fastest way to finish as `{ seconds, buttons }` |
| `L.objects`, `L.find('heart')` | the objects, as in `look.md`: `path`, `at`, `shapes`, `scripts` |

**A moment** (`L.start`, what `place` and `reach` give, and `r.end`):

| | |
|---|---|
| `await m.play('right 0.5, right+jump 0.3, wait 1', { watch })` | plays on from there. Buttons, then seconds, or physics steps such as `5t`. |
| `m.place(...)`, `m.set({ 'GameManager.Instance.Lives': 1 })`, `m.call('PlayerHealth.Kill()')` | the same moment with something changed on purpose. A text that begins with `=` is worked out first: `m.set({ 'scene.found': '=scene.total' })`. |
| `await m.on('Platforms/Lift')` | the player put on top of something, where it is at that moment |
| `await m.describe()` | all objects at that moment |
| `await m.film('right 2', { every: 0.1, close: true })` | a sheet of pictures of what happens with these buttons. `every`: seconds between two pictures (0.25). `close`: follow the player; a number such as `5` shows more around them. `title`: what to write above it. `view`: look from somewhere else in 3D, such as `{ turn: 90, tilt: 30, zoom: 0.5 }` (degrees, and how many times as far away). The game does not notice. Gives `{ file, shots }`, and the file is named in the output. Open it to look at it. |
| `await m.picture('right 0.5')` | one large picture of the moment after these buttons, for small things. Also takes `view` and `close`. |
| `await L.cameraButtons()` | the buttons that move the camera but not the player, found by trying them. Press one as `=name`: `L.start.film('=zoom_in 2')`. |

Buttons are `left`, `right`, `up`, `down`, `jump`, or any key or action of the game: `p`, `r`, `e`, `return`, `escape` in Unity; input actions such as `pause`, or `key:P`, a gamepad button `joy:0` or a stick `axis:0:-0.5`, in Godot; `p`, `Enter`, `Escape` in web games. A button that is named in two parts in a row stays down. Put `wait 0.1` in between, or write `jump!`, to press it again.

**What you get back:** `r.ticks` (every physics step: `s` seconds, `at` the feet, `health`, `lives`, `score`, `scene`, `loads`, `timeScale` and what you watch), `r.last`, `r.errors` (`message`, `where`), in Godot also `r.complaints` (what the engine itself complains about, such as a missing file), `r.end` (the moment to go on from), `r.changes('health')` (when a value changed), `r.table(0.25)` (rows to look at, with everything that you watch). It goes on when another level is loaded, so you can finish a level and see what happens in the next one: `loads` counts how often a level was loaded. If a screen in between waits for a button, Gremlin presses it in web games. In Godot and Unity you press it yourself.

**What you can watch, set and call:**

| Engine | An object in the level | The rest of the game |
|---|---|---|
| Unity | `@Hazards/Steam@.transform.position.y`, `@Lever@.Lever.pulled` (object, then component) | `GameManager.Instance.Lives`, `PlayerHealth.Health` (also private fields; a class without `Instance` means the one in the scene) |
| Godot | `@Platforms/Lift@.position.y`, `@Door@.is_open` | `player.velocity.y`, `scene.time_left`, `GameState.lives` (an autoload), any expression, also with `Input`, `InputMap`, `ProjectSettings` and `AudioServer` |
| Web | `level.platforms[2].x` | `lives`, `player.vy`, any expression |

Coordinates are always the game's own, as in `look.md` and the test report. In Godot 2D and web games, y goes down. Distances in the test report are in meters: `L.unit` says how many of the game's units that is.

To take pictures without writing a file: `node src/cli.js film <game> "right 1, right+jump 0.3, wait 1" --level 2 --every 0.1 --close`. With `--last` you get one large picture of the last moment, and `--turn 90`, `--tilt 30` and `--zoom 0.5` look from somewhere else.

**Good experiments**

- Let an experiment run long enough. A jump takes most of a second, so end with a `wait`, and check in `r.table()` that the player really got to where you wanted. An experiment in which nothing happened proves nothing.
- Sounds are played on the real clock, not the one of the game, so do not wait for one to end.
- Things that depend on chance are the same every time. Try several moments or places instead of the same experiment again.
- Measure, and compare with how it should be: another object of the same kind, or the same thing before dying.
- Putting the player somewhere or changing a value is fine to look at a mechanism. If the question is whether a player can get somewhere, use `reach` or play it.
- To see how hard a jump is, try it from many starting points: `for (let run = 1; run < 40; run++) ... \`right ${run}t, right+jump 0.5, right 0.3\``, and count how often it works. People are 0.05 to 0.1 seconds off.
- If an item seems out of reach, compare with the highest point of a jump from the nearest floors, and check with `L.explore(1000000)`.
- To judge a danger, watch it for one full cycle from `L.start` without touching anything.
