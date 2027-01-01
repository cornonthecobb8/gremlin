# Gremlin

Crash-test dummies for games. Gremlin plays your game thousands of times without graphics and reports what is broken, unfair or boring, with a replay of each problem.

It is made for AI coding agents, which can write a game quickly but struggle to tell whether it plays well. There are four ways to use it:

- **Automatic test:** one command, and Gremlin looks for the kinds of problems it knows. People can run this too.
- **Review by an AI:** your AI agent reads the code, Gremlin describes every level in words, and the agent proves each suspicion by playing the real game. This finds far more. See [Review a game with an AI](#review-a-game-with-an-ai).
- **Pictures:** Gremlin takes pictures of the real game while it plays, so that an AI can also see what only eyes can judge. See [Look at the game](#look-at-the-game).
- **After a change:** Gremlin plays the old and the new version with the same buttons and says what is different for the player. See [Did my change break something?](#did-my-change-break-something)

There is no AI inside Gremlin itself, so it is free to run and needs no account.

**Status:** early. It works on:

- 2D and 3D platformers made in **Godot 4** or **Unity 6**, without changing the project
- 2D platformers made as a **web page** with plain JavaScript and a canvas, also without changes
- other games written in **JavaScript**, if you write a small adapter: grid games with fixed levels or random floors, and 3D platformers

## Try it

You need Node 20 or newer. There is nothing to install. For Godot and Unity games you also need that engine.

```
node src/cli.js test games/dungeon/dungeon.js
```

Then open `report/report.html`.

For a web game, name the page:

```
node src/cli.js test my-game/index.html
```

For a Godot or Unity game, put a small file called `gremlin.json` next to the project and test that:

```json
{ "engine": "godot", "levels": ["res://levels/level_1.tscn", "res://levels/level_2.tscn"] }
```

```
node src/cli.js test path/to/gremlin.json
```

Gremlin never changes your game, and it does not matter what you call things. It presses every button to see what moves, touches every kind of object to see whether it hurts, disappears or opens the next level, and watches every number in your scripts to find out which one is the health. To see what it found and correct it, run `node src/cli.js names path/to/gremlin.json` (see [docs/ENGINES.md](docs/ENGINES.md#correcting-it)). Five levels of a web game take about a minute. In Godot and Unity, five small levels take about 10 to 20 minutes, and big ones up to an hour or more. The report is updated after every level.

To play the example games yourself, run `npm run play`, then open `play.html` in `games/dungeon`, `games/roguelike` or `games/sky`.

| Game | What it is |
|---|---|
| `games/dungeon` | Eight levels with ten planted problems, and a fixed version |
| `games/holdout` | Seven levels with ten more, planted by someone who had not seen the checks |
| `games/roguelike` | Random floors, a shop, relics that stack and a boss |
| `games/roguelike-blind` | The roguelike with ten problems, planted by someone who had not seen the checks |
| `games/sky` | A 3D platformer with ten planted problems, and a fixed version |
| `games/godot-hop`, `games/unity-hop` | The same small 3D platformer in Godot and in Unity |
| `games/web-hop` | A small 2D platformer as a web page. Open `index.html` to play it. |

## Review a game with an AI

Give your AI coding agent this:

> Read docs/REVIEW.md in the gremlin folder and follow it to review my game at `path/to/my-game`.

Works for Godot, Unity and web games. Two commands make it possible:

- `look` turns every level into something an AI can read: maps, a list of all things and their settings, and what is odd about them ("this platform is solid from x -35 to -31, but its picture goes to -29"). In 3D it also names settings that only show from some distance: things that are see-through where the player is, shadows that end too early, a camera that cuts things open, and scenery that hangs above the ground.
- `try` runs small experiments in the real game: press these buttons, put the player there, watch that value. Each takes about a second.

```js
await claim('Restarting from the pause menu leaves the game frozen', async (note) => {
  const L = await level(1);
  const r = await L.start.play('right 0.5, p 0.1, wait 0.3, r 0.1, wait 1, right 1');
  return r.last.timeScale === 0;
});
```

## Commands

| Command | What it does |
|---|---|
| `test <game>` | Plays the game and reports problems. Options: `--level`, `--bot`, `--runs`, `--seed`, `--out`, `--json` |
| `show <game> <round>` | Prints a round as text, tick by tick. For platformers: `show <game> <report.json> <problem number>`. Options: `--from`, `--to`, `--every`, `--seed`, `--kit` |
| `compare <before.json> <after.json>` | Shows what a change fixed or broke |
| `names <game>` | Shows which buttons, values and objects Gremlin recognized, and drafts a map you or your AI can correct |
| `look <game>` | Describes every level in words and maps. Options: `--level`, `--out` |
| `try <game> <experiments.mjs>` | Runs experiments that prove or disprove a suspicion |

## The bots

- **Careful** dodges, heals and fights before heading for the exit.
- **Casual** plays like Careful, but reacts more slowly and misses some attacks. It only joins games with whole runs.
- **Reckless** runs for the exit.
- **Gremlin** tries to break things: odd corners, repeated actions, button mashing.

Bots wait at least 0.3 seconds before reacting to an attack, because people cannot react instantly either.

## Platformers

In a platformer there is no map to follow, so Gremlin explores. It saves its place at every spot it can stand on, then tries random moves from those spots until it stops finding new ones. That shows which places can be reached, which cannot, and where you get stuck.

Then it replays each jump on the way to the goal with the small timing errors people make, to see how often it works. After that it runs experiments, such as walking into every hazard on purpose, dying with the key in hand, or touching the goal twice. It looks for:

- **Getting stuck:** places with no way out except dying, keys or platforms that are gone for good after dying, items nobody can reach
- **Dying and starting over:** respawn points that kill you, checkpoints that do not work or still count in the next level, lives that never run out, deaths that cost nothing or cost two lives
- **Rules that break:** goals that lead to the wrong level or skip one, hazards that do nothing, health over the maximum, coins that pay twice or differently, endless jumping, keys you can skip, a push that never stops, numbers on the screen that are wrong, players who go on without any health, a clock that runs on during a pause, a game that stops when you collect everything
- **Leftovers:** a level that plays differently after starting over or after finishing the level before it, because something was not put back, or a key that is still on the screen
- **Movement:** floors you fall through, platforms that come back but are not solid, being flung through walls, walls and ceilings that hold you up, running animations that freeze, characters that do not look normal again after a jump or a death, running that is faster in one direction, characters that stop when you turn around, lifts you fall through, platforms that drift or do not carry you, places where jumping does nothing, dashes that never run out, springs that get weaker when you jump, a game that plays differently on faster screens
- **Unfair or tedious:** jumps that need near-perfect timing, a first level that is too hard, dangers you cannot see in time or that come without a warning, hits you cannot avoid, items that always cost health, long waits, empty stretches, side paths with no reward, checkpoints in useless places, walls that hide the player

Every finding is played again from the very start of the level. If it does not happen again, it is left out.

"Seems impossible" means Gremlin searched hard, several times, and never got there. It is strong evidence, not proof.

## Look at the game

```
node src/cli.js film path/to/gremlin.json
```

An AI agent cannot sit in front of the screen, so this makes sheets of pictures that it can read: how each level begins, the character in every movement, every kind of thing up close and when the player touches it, the score with one more digit, everything the player can do with the camera, and the way through the level. It works for Godot, Unity and web games, takes one or two minutes per level, and opens no window that gets in your way. To see one moment only, name the buttons: `film <game> "right 1, right+jump 0.3" --every 0.1 --close`.

Godot needs a computer with a screen. Web games are drawn by Edge, Chrome or a similar browser that is already installed, hidden and with a profile of its own. In Unity, text that a script draws with `OnGUI` is not in the pictures.

The first games it was tried on were the examples in this repository. The Godot level turned out to have no light at all, and in the Unity level everything was white, so that nobody could have told a coin from a spike. Thousands of automatic tests had not noticed.

## Did my change break something?

```
node src/cli.js compare path/to/gremlin.json --since HEAD
```

This gets the last commit out of git (any commit, branch or tag will do), without touching your files. Then it explores both versions of a platformer side by side: every move is played in both, with the same buttons and from the same moment. Where they part, it tries that jump again a bit earlier, a bit later and in other directions. You get a list of what worked before and does not now, and the other way around, each with the buttons to repeat it. You can also name two folders: `compare old-game new-game`.

An example from a real game. The usual fix for a player who sticks to ceilings is to set the upward speed to zero. Comparing took one minute and showed that 22 late jumps, which used to scrape past the edge of a platform and land, now end in a fall. With a slightly different fix it was 2.

A game compared with itself is exactly the same in every move, in Godot, Unity and on a web page, so a difference in the list really comes from the change. Whether you want it is up to you. It says nothing about problems that both versions have.

## How well does it work?

Finding problems you planted yourself is easy, so AI agents that had not seen the checks each hid 10 problems in a new game.

**Review by an AI.** The reviewers only got the game, Gremlin and `docs/REVIEW.md`. They were not told that anything was hidden.

| Game | Found | False alarms | Reviewer |
| --- | --- | --- | --- |
| Web page (JavaScript) | 10 of 10 | 0 | a fresh AI, in 14 minutes |
| Godot, 3D | 10 of 10, and 2 real bugs that nobody had planted | 0 | a fresh AI, in 54 minutes |
| Unity, 2D | 10 of 10 | 0 | the AI that built Gremlin, before it saw the answers |

Two cautions: the automatic test had been improved on the first two games before, and all hidden problems were made by the same kind of AI that reviewed them.

**A real game with real bugs.** So a fresh AI also reviewed an old version of a popular open-source starter kit for Godot, from before five bugs were fixed that people had found in it. It found **both bugs that change how the game plays** (a coin counter that never moves, and platforms that fall faster on faster screens). It missed the three that you can only see (two animations, and clouds that do not fade near the camera), because Gremlin could not take pictures yet. It also reported 13 other things, most of them measured in the running game. Some are real bugs: in the newest version of the kit, the player still sticks to the underside of platforms for up to 0.28 seconds per jump, which was repeated in plain Godot, without Gremlin, with nothing but key presses. Others are more a matter of taste, such as a jump that is ignored if it is pressed just before landing.

The automatic test found neither of the two bugs at first. It has checks for both now, so that game is no longer a fair test for it.

**Only what can be seen.** After Gremlin had learned to take pictures, one AI hid 10 purely visual bugs in the newest version of the same kit, without knowing Gremlin. Another fresh AI, which was asked to review how the game looks but not told that anything was hidden, found **9 of 10 in 12 minutes, with no false alarms**: among them a flag that floats above the ground, shadows that end too close to the camera, and an idle animation that freezes after the first walk. It missed clouds that were far too transparent, and even called them fine. This is one game and one review, and both AIs were of the same kind, so take it as a good sign and not as a promise. Since then, `look` has learned to name settings like that of the clouds, so this game is no longer a fair test either.

**Automatic test only.** These are the scores of the first test of each game, before anything was fixed because of it:

| Game | Found | False alarms |
| --- | --- | --- |
| Grid dungeon (JavaScript) | 5 of 10 | 3 |
| Roguelike (JavaScript) | 3 of 10 | 0 |
| 3D platformer (JavaScript) | 4 of 10 | 1 |
| Godot, two games | 3 of 10 each | 0 |
| Godot, third game | no report within 50 minutes; later 4 of 10 | 1 |
| Godot, fourth game | 2 of 10 | 1, on the copy without problems |
| Unity | 3 of 10 | about 12 |
| Unity, second game | did not start (Gremlin could not build it) | - |
| Web page (JavaScript) | 3 of 10 | about 25 |

So on a game it has never seen, expect it to find **about 3 of 10 problems**, and check what it reports. The very first Godot test, before these, gave almost only false alarms.

After each test the checks were improved. On the web page game the last run found 8 of the 10, and nothing wrong in the copy without problems. A ninth, a freeze that needs unlucky timing, only turns up in some runs. That is no longer a fair test, because the checks were changed with those problems in mind. How much better it does on a new game has not been measured.

## What it looks for

- **Broken:** crashes, levels that cannot be finished, places you get stuck, ways to lock yourself out, gaps in the map, items nobody can reach, enemies inside walls, wrong shop prices, impossible numbers
- **Unfair:** attacks too fast to react to, attacks through walls, enemies that heal faster than you can hurt them, sudden difficulty spikes
- **Unbalanced:** items that do nothing or make you worse off, one choice that beats the rest, overpowered combinations, endless points, shop items nobody can afford, bosses you can ignore
- **Boring:** long stretches where nothing happens

To judge an item, Gremlin plays the same round twice, once with the real item and once with a dud that looks the same but does nothing. Any difference has to come from the item.

## What it cannot do

- **Judge how the game looks.** The automatic test only notices a few things, such as a running animation that stops. It can take [pictures](#look-at-the-game), but an AI or a person has to look at them.
- **Tell you whether a game is fun.** You still need people for that.
- **Find problems it has no check for.** "No problems found" by the automatic test means none of the kinds listed above. Let an AI review the game for the rest.
- **Play as well as a person.** A low win rate may be the bot's fault, so check by hand.

## Connect your own game

See [docs/ADAPTER.md](docs/ADAPTER.md). If you are an AI agent, start with [AGENTS.md](AGENTS.md).

## Contributing

Yes please. [CONTRIBUTING.md](CONTRIBUTING.md) says what helps most. The code is under the [MIT license](LICENSE).
