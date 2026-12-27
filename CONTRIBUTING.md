# Contributing

Bug reports, ideas and pull requests are welcome.

## The most useful things

- **Try Gremlin on your own game** and open an issue with what it got wrong: a problem it missed, a false alarm, or a game it could not start. Add the output of the command, and the game or a small piece of it if you can share it.
- **Add a check** for a kind of problem it misses.
- **Support another engine.** The end of `docs/ENGINES.md` says what an engine has to answer.

## Working on the code

You need Node 20 or newer. There is nothing to install.

```
npm test
```

The tests for Godot and Unity are skipped if you do not have that engine. With both, all tests take about 20 minutes. To run a few: `node --test --test-name-pattern="web" test/engines.test.js`.

| Folder | What is in it |
|---|---|
| `src/space` | Exploring a platformer, judging what was found, and comparing two versions (`twin.js`, `versions.js`). It knows nothing about engines. |
| `src/engines` | One folder per engine: starting a game, pressing buttons, saving and restoring a moment |
| `src/probe` | `look`, `film` and `try`, for AIs that review a game (`docs/REVIEW.md`) |
| `src/bots`, `src/run.js`, `src/analyze.js` | Grid games and roguelikes |
| `games` | Example games, some with problems planted on purpose |
| `test` | The tests |

## Rules of the house

- **No dependencies.** Gremlin should run right after it is downloaded.
- **A false alarm is worse than a miss.** Every finding has to be replayed from the start of the level before it is reported.
- **Test with a game that is fine and with the same game broken.** A new check should find the problem in one and stay quiet about the other.
- **Do not tune a check to one game.** If you add a check because of a certain game, say so. Scores on that game no longer count as a fair test.
