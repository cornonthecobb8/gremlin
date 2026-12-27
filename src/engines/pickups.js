// Which scripts belong to something the player can collect? Not every game calls that a coin. But if a
// script waits for a touch, then removes its own object, and does no harm, it is most likely a pickup.
const OTHER = /heart|health|heal|life|lives|potion|med|food|key|power|check|goal|exit|door|gate|switch|lever|button|crumbl|bullet|shot|enemy|trap|bomb|mine/i;
const HARM = /\b\w*(hurt|damage|die|kill|harm|explode|respawn)\w*\s*\(/i;

export function pickupsOf(scripts, touch, leave) { // scripts: [[name, text], ...]
  return scripts.filter(([name, text]) => !OTHER.test(name) && touch.test(text) && leave.test(text) && !HARM.test(text)).map(([name]) => name).sort();
}

// A game with "Spark" pickups probably counts them in something like "sparks".
export function countersOf(names) {
  return [...new Set(names.flatMap((n) => {
    const w = n.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toLowerCase().replace(/_?(pickup|collectible|collectable|item|object)$/, ''), many = w.endsWith('y') ? `${w.slice(0, -1)}ies` : `${w}s`;
    return w ? [many, `${w}_count`, `${many}_collected`, `collected_${many}`, `total_${many}`, `${w}`] : [];
  }))];
}

// Bells to ring, levers to pull, stones to light: a trigger with a yes/no value that is set when it is touched, and never
// set back. Often several of them open something together, so having touched one of them is progress.
const NO_LATCH = /check|goal|finish|exit|enemy|trap|bomb|mine|bullet|shot|crumbl|coin|gem|heart|health|life|hazard|spike|water|zone|hint|sign|tutorial|text|dialog|message|music|camera/i;
const LEADS = /\.emit\s*\(|emit_signal|\.?Invoke\s*\(|call_group|SendMessage|\b\w*(open|unlock|activat|register|ring|light|solve)\w*\s*\(/i;
export function latchesOf(scripts, touch, declared) { // declared: finds the names of the yes/no values that start as no
  const out = {};
  for (const [name, text, key = name] of scripts) {
    if (NO_LATCH.test(name) || !touch.test(text) || !LEADS.test(text)) continue;
    for (const [whole, v] of text.matchAll(declared)) {
      const rest = text.replace(whole, '');
      if (new RegExp(`\\b${v}\\s*=\\s*true\\b`).test(rest) && !new RegExp(`\\b${v}\\s*=(?!=)(?!\\s*true\\b)`).test(rest)) { out[key] = v; break; }
    }
  }
  return out;
}
