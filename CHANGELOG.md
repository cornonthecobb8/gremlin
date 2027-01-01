# Changes

## 0.2.0 (not released yet)

**Reviews by an AI.** An AI agent can now find problems that Gremlin has no check for: it reads the code, and Gremlin proves or disproves what it suspects.
- `look` describes every level in words and maps, and lists what is odd: one thing that differs from the others of its kind, pictures that do not match what is solid, paths in the code that lead nowhere.
- `try` runs small experiments in the real game: press any button, put the player anywhere, change and watch any value, on any screen speed.
- `docs/REVIEW.md` is the guide for the agent.
- In Godot, experiments can also use gamepads (`joy:0`, `axis:0:-0.5`), engine classes such as `AudioServer`, and another number of physics steps per second.

**Names no longer matter** in Godot and Unity games. Gremlin finds the buttons, the player, health, lives, score, hazards, items, keys, checkpoints, springs and the goal by trying things.
- Items that stay in the level and only remember that they were taken are understood too, and so are bells and the like that are counted.
- `names` shows what it recognized, and `things` in `gremlin.json` corrects it.

**Pictures.** `film` plays the real game and makes sheets of pictures for an AI to look at: an album of every level, or any moment. Experiments can do the same with `film(...)`. Works for Godot, Unity and web games, without a window that gets in the way.
- The album also shows stopping and turning around, what happens when the player touches things or jumps against them, the score with one more digit, and everything the player can do with the camera. Gremlin finds the buttons of the camera by trying them.
- `--last` makes one large picture. `--turn`, `--tilt` and `--zoom` look from somewhere else in 3D, without the game noticing.
- In 3D, `look` lists settings that only show from some distance: things that are see-through where the player is, shadows that end early, a camera that cuts things open, things drawn through walls, dust that sticks to the player, and scenery that hangs above the ground.

**Comparing two versions.** `compare <game> --since HEAD`, or `compare <old game> <new game>`, plays two versions of a platformer with the same buttons and says what worked before and does not now, and the other way around. For Godot, Unity and web games, and for 3D games in JavaScript.

**The automatic test**
- New checks: falling through rising lifts, stopping when turning around quickly, a clock that goes on during a pause, living on without health, errors when everything is collected.
- Two checks learned from bugs in a real game: a counter on the screen that never moves at all, and platforms that fall faster on a faster screen once somebody stands on them.
- Two checks of how the character looks (Godot and Unity): a running animation that stops, and a character that does not look normal again after a jump or a death.
- Another check learned from a real game: jumping against the underside of something should end the jump, not leave the player hanging there.
- The report uses the game's own coordinates, counts a mistake in the code once instead of once per level, and lists findings that could not be repeated.
- Several platforms on the same path count as one when it comes to waiting.
- A level without a goal is explored and checked, instead of being called impossible to finish.

## 0.1.0

First version: grid games, roguelikes, 3D platformers, Godot, Unity and web games.
