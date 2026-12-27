// Which way each action moves the player. n is away from the camera (-z), e is right (+x).
const WAY = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };

export function indexActions(names) {
  const out = [];
  names.forEach((name, i) => {
    if (!WAY[name]) return;
    const [x, z] = WAY[name], len = Math.hypot(x, z), jump = names.indexOf(`${name}+jump`);
    // The same direction together with other buttons, such as dash.
    const acts = names.flatMap((n, k) => (n.startsWith(`${name}+`) && k !== jump ? [k] : []));
    out.push({ name, i, jump, acts, x: x / len, z: z / len, straight: len === 1 });
  });
  return out;
}

// Buttons that are no use for getting anywhere. Only single checks press them.
export const ASIDE = new Set(['both', 'pause']);

// The first input of each stretch is marked, because the player lets go of everything
// between stretches. It matters for games that only jump on a fresh press.
export const FRESH = 1000;
export const plain = (a) => a % FRESH;
