# Using Gremlin as an AI agent

**Asked to review a game or find its bugs?** Read `docs/REVIEW.md`. Reading the code and proving what you suspect finds far more than the automatic test alone.

**Changed how something looks?** Do not guess. `node src/cli.js film <game> "right 1, wait 0.5" --every 0.1 --close` makes one picture with all moments on it. Open it with your tool for reading images. `--last` makes one large picture, and in 3D `--turn 90`, `--tilt 30` and `--zoom 0.5` look from somewhere else. Without buttons, it makes an album of the whole level.

While you are building or fixing a game:

1. Test: `node src/cli.js test <game> --out report/before`. `<game>` is a JavaScript adapter, an HTML page, or a `gremlin.json` for a Godot or Unity project. Add `--json` for machine-readable output. Exit code 0 means no high-severity problems, 1 means some, 2 means Gremlin could not run.
2. Look at a problem before fixing it. Each one names a round and a tick: `node src/cli.js show <game.js> 5-careful-0 --from 0 --to 20`. If you used `--seed` or the report shows `--kit`, use the same ones here.
   For 3D, web, Godot and Unity games, name the report and the problem number instead: `node src/cli.js show <game> report/before/report.json 2 --every 5`.
3. Change one thing.
4. Look at what your change does to the rest of the game: `node src/cli.js compare <game> --since HEAD` plays the last commit and your version with the same buttons, and lists what worked before and does not now. It takes about a minute per level and works for platformers. A fix often costs something somewhere else, so read the whole list, and look for a better fix if you do not want what you see.
5. Test again into another folder, then run `node src/cli.js compare report/before/report.json report/after/report.json` to see which problems are gone and which are new.

Use `--level 5` while working on one level, then test every level at the end, because a fix can break something else.

Win rates are for bots, not people. Use them to compare before and after, not as a target. Do not weaken a check in `src/analyze.js` to make a report pass.

To connect a game:

- **Godot or Unity:** write a small `gremlin.json` and read `docs/ENGINES.md`. The project itself is not changed. Then run `node src/cli.js names <game>`: Gremlin shows what it recognized by trying things. You know the code, so add what is wrong or missing to `gremlin.json` (`things`, `health`, `score`...), because Gremlin cannot check what it cannot see.
- **A web page with a canvas:** run `node src/cli.js test my-game/index.html`. It needs no setup unless the lines under "What Gremlin is reading" are wrong. See "Web pages" in `docs/ENGINES.md`.
- **Other JavaScript games:** write an adapter and read `docs/ADAPTER.md`.
- **Another engine:** see the end of `docs/ENGINES.md`.

Tests of Godot and Unity games take minutes, not seconds, and a big game can take 45. Use `--level` while you work, and run it in the background if you can. The report in `--out` is updated after every level, and `meta.unfinished` lists the levels that are still to come, so you can start on the first problems right away.
