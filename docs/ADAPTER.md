# Connecting a game to Gremlin

For games made in Godot or Unity, see [ENGINES.md](ENGINES.md) instead.

Gremlin can test games that can be stepped one tick at a time in JavaScript, without graphics. This page covers games on a **grid** first. For 3D, see [3D games](#3d-games). You connect one by writing an adapter: a file whose default export has the parts below. `games/dungeon/engine.js` is a complete example.

The one hard rule is that **the game must be deterministic**. All randomness has to come from the `seed`. Never use `Math.random()` or the clock. Gremlin replays rounds and stops with an error if they differ.

## Required

| Part | What it is |
|---|---|
| `name` | Game name |
| `levels` | List of level ids, as strings |
| `actions` | List of action names. Must include `wait`, `up`, `right`, `down`, `left` and `attack`. Include `potion` if the game has healing items. |
| `ticksPerSecond` | How fast the game normally runs |
| `maxTicks` | When to give up on a round |
| `create({ level, seed })` | Returns a new state object |
| `step(state, action)` | Advances the state by one tick, in place |
| `status(state)` | `'playing'`, `'won'` or `'lost'` |
| `observe(state)` | What the player can see (below) |
| `map(state)` | Rows of tile names: `wall`, `floor`, `void`, `goal`, `door`, `gate`, `ledge`. `void` means outside the level. |
| `canMove(state, x, y, dir)` | Could the player walk from this tile? `dir`: 0 up, 1 right, 2 down, 3 left. Use the game's real rule and ignore enemies. |
| `events(state)` | What happened on the last tick (below) |

## Optional

| Part | What it is |
|---|---|
| `levelNames` | `{ id: 'Name' }`, used in reports |
| `dropGear(state, kind)` | For games with fixed levels. Removes the effect of a piece of gear the player just picked up. Without it, Gremlin skips the "does this item do anything?" test. |
| `version(state)` | A number that changes whenever anything that affects walking changes: doors, gates, keys, walls. Makes testing faster. |

## Games played as whole runs

For roguelikes and similar games, use a single level, such as `levels: ['run']`, and add:

| Part | What it is |
|---|---|
| `floors` | How many floors a full run has |
| `observe(state).floor` | The current floor, starting at 1 |
| `gear` | List of every gear kind that can stack during a run |
| `giveGear(state, kind, dud)` | Gives the player that gear. If `dud` is true, the player owns it but it has no effect. Used to measure what each item and each pair of items really does. |

`maxTicks` covers the whole run. `games/roguelike/engine.js` is a complete example.

## observe(state)

```js
{
  player: { x, y, hp, maxHp, facing, canAttack, canMove, heals, range, gear: [] },
  goal: { x, y },
  score: 0,
  things: [
    { id, kind: 'slime', role: 'enemy', x, y, hp, maxHp, boss: false,
      danger: { age, inTicks, radius, shape: 'square' } }, // only while winding up an attack
    { id, kind: 'shield', role: 'pickup', use: 'gear', x, y },
  ],
}
```

- `role`: `enemy`, `pickup`, `interact` (attack it to use it) or `scenery`.
- `use`, for pickups: `key`, `heal`, `score`, `boost` (a permanent bonus) or `gear`.
- `choice`: give the same name to items where taking one removes the others.
- `danger.shape`: `square`, or `diamond` (counted in steps). For any other shape, leave out `radius` and `shape` and list the tiles instead: `cells: [[x, y], ...]`.
- `price`: for things in a shop. Also set `player.gold`. Walking onto the item buys it.
- `interact` things must be solid. The player attacks them from the next tile.

## events(state)

| Event | Needed for |
|---|---|
| `{ type: 'damage', by, amount, warningTicks }` | Unfair attacks. `warningTicks` is how long the attack was visible first. |
| `{ type: 'score', amount, source, x, y }` | Endless points |
| `{ type: 'pickup', item, price, x, y }` | Item tests and shop prices |
| `{ type: 'hit', target, amount }` | Enemies that heal too fast |
| `{ type: 'kill', target }`, `{ type: 'lost', by }` | Statistics |

Any event counts as "something happened" for the boredom check.

## 3D games

Set `space: '3d'`. The world is made of boxes, distances are in meters and `y` is up. `games/sky/engine.js` is a complete example.

| Part | What it is |
|---|---|
| `name`, `levels`, `levelNames`, `ticksPerSecond` | As above |
| `actions` | The first must be `wait`. Use `n`, `ne`, `e` and so on for directions, and `n+jump` for jumping while moving. |
| `create({ level })`, `step(state, action)`, `status(state)`, `events(state)` | As above |
| `clone(state)` | Optional but much faster. Returns an independent copy. |
| `observe(state)` | `{ player: { x, y, z, hp, maxHp, on }, goal: { x, y, z }, score, things }`. The position is the middle of the feet. `on` is the id of the box the player stands on, or 0 in the air. |
| `boxes(state)` | Every box right now: `{ id, kind, moving, solid, x, y, z, w, h, d }`, measured from the lowest corner. Ids start at 1. |
| `bottom(state)` | Height below which the player should have died |
| `bodyRadius`, `bodyHeight` | Size of the player |
| `progress(state)` | Optional text that changes when new places open up, such as the number of keys held |

Events: `damage` (with `by`), `respawn` (with `at`, the checkpoint number, 0 for the start), `score` (with a unique `source` for each item), `pickup` (with `item`), `won` and `lost`.
