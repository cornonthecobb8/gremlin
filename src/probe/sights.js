// What can look wrong although nothing is broken: settings that only show from some distance, or when something is in front.
// For "gremlin look", and for the album. See docs/REVIEW.md.
const n2 = (v) => Math.round(v * 100) / 100;

// The highest solid thing below a place: { o, top }, or null. `up` is -1 in games where y goes down.
export function below(objects, [x, y, z], { up = 1, flat = false, slack = 0, not = () => false } = {}) {
  let best = null;
  for (const o of objects) if (!o.player && !o.off && !not(o)) for (const s of o.shapes ?? []) {
    if (s.trigger || s.off || x < s.min[0] || x > s.max[0] || (!flat && (z < s.min[2] || z > s.max[2]))) continue;
    const top = up > 0 ? s.max[1] : s.min[1];
    if ((y - top) * up > -slack && (!best || (top - best.top) * up > 0)) best = { o, top };
  }
  return best;
}

// `far`: how far the camera is from the player when it has settled.
export function sights({ name, flat, objects, unit, far }) {
  const out = [], say = (o, text) => out.push(`"${o.path}" in level ${name} ${text}`), me = objects.find((o) => o.player)?.path;
  if (flat) return out;
  const inside = (o, p) => p && o.path.startsWith(`${p}/`), alive = objects.filter((o) => /Character|Rigid|Animatable|Dynamic|Kinematic/.test(o.body ?? '')).map((o) => o.path), once = new Set();
  const first = (o, what, text) => { const key = `${o.name.replace(/[\s_()-]*\d+\)?$/, '')} ${what}`; if (!once.has(key)) { once.add(key); say(o, text); } }; // once for every kind
  for (const o of objects) {
    if (far && o.current && o.eye) {
      if (o.eye[0] > far * 0.2) say(o, `cuts off everything closer than ${n2(o.eye[0])} (near), and the player is only ${n2(far)} away. What does it look like when the camera comes closer?`);
      if (o.eye[1] < far * 2.5) say(o, `shows nothing farther away than ${n2(o.eye[1])} (far), and the player is ${n2(far)} away`);
    }
    if (far && o.shadow && o.shadow < far * 2) say(o, `has shadows only up to ${n2(o.shadow)} from the camera, and the player is ${n2(far)} away. Do shadows vanish?`);
    for (const l of o.looks ?? []) {
      if (l.through) first(o, 'through', 'is drawn in front of everything, so it can be seen through walls and through the player');
      if (l.fade && l.fade[1] > l.fade[0] && far && l.fade[1] > far * 0.6) first(o, 'fade', `is only solid from ${n2(l.fade[1])} away from the camera (invisible at ${n2(l.fade[0])}), and the player is ${n2(far)} away. So it is see-through right where the player is`);
      if (l.fade && l.fade[1] < l.fade[0] && far && l.fade[1] < far * 1.5) first(o, 'fade', `fades out from ${n2(l.fade[1])} to ${n2(l.fade[0])} away from the camera, and the player is ${n2(far)} away`);
    }
    if (o.sticky && !o.off && (inside(o, me) || alive.some((p) => inside(o, p)))) first(o, 'sticky', 'moves its particles along with itself. Right for an aura, wrong for dust, smoke or a trail, which should stay behind');
  }
  // Scenery that hangs just above the ground.
  const solid = (o) => objects.some((q) => (q === o || inside(q, o.path) || inside(o, q.path)) && (q.shapes?.length || q.scripts?.length || q.player));
  for (const o of objects) {
    const l = o.looks?.find((q) => q.min && !q.off);
    if (!l || o.off || o.text || solid(o) || objects.some((q) => q.path.startsWith(`${o.path}#`))) continue;
    const under = below(objects, [(l.min[0] + l.max[0]) / 2, l.min[1], (l.min[2] + l.max[2]) / 2]), gap = under && l.min[1] - under.top;
    if (gap > 0.1 * unit && gap < 1.2 * unit) say(o, `hangs ${n2(gap)} above "${under.o.path}"`);
  }
  return out;
}
