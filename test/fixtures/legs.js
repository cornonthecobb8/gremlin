// A copy of the Godot example with a character whose leg moves, and with mistakes in its animations: "walk" does not loop,
// "land" keeps the pose of the jump, "die" makes the character smaller after every death.
import fs from 'node:fs';

export function legs(dir, mistakes = []) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync('games/godot-hop', dir, { recursive: true });
  const scene = `${dir}/scenes/player.tscn`, script = `${dir}/scripts/player.gd`;
  fs.writeFileSync(scene, `${fs.readFileSync(scene, 'utf8').trimEnd()}\n\n[node name="Body" type="Node3D" parent="."]\n\n[node name="Leg" type="Node3D" parent="Body"]\n\n[node name="Moves" type="AnimationPlayer" parent="."]\n`);
  const make = (name, long, loop, keys) => `\tvar ${name} := Animation.new()\n\t${name}.length = ${long}\n\t${name}.loop_mode = Animation.LOOP_${loop ? 'LINEAR' : 'NONE'}\n\t${name}.add_track(Animation.TYPE_VALUE)\n\t${name}.track_set_path(0, "Body/Leg:rotation:x")\n${keys.map(([t, v]) => `\t${name}.track_insert_key(0, ${t}, ${v})\n`).join('')}\tkit.add_animation("${name}", ${name})\n`;
  let s = fs.readFileSync(script, 'utf8').replaceAll('\r\n', '\n');
  s = s.replace('func _physics_process(delta: float) -> void:', `func _ready() -> void:\n\tvar kit := AnimationLibrary.new()\n${make('idle', '2.0', true, [['0.0', '0.0'], ['1.0', '0.1'], ['2.0', '0.0']])}${make('walk', '0.6', !mistakes.includes('walk'), [['0.0', '0.0'], ['0.15', '0.8'], ['0.45', '-0.8'], ['0.6', '0.0']])}${make('jump', '0.3', false, [['0.0', '0.0'], ['0.3', '1.4']])}\t$Moves.add_animation_library("", kit)\n\nfunc animate(moving: bool) -> void:\n\tvar next := "jump" if not is_on_floor() else "walk" if moving else ${mistakes.includes('land') ? '"jump" if $Moves.current_animation == "" and $Moves.assigned_animation == "jump" else "idle"' : '"idle"'}\n\tif $Moves.assigned_animation != next: $Moves.play(next)\n\nfunc _physics_process(delta: float) -> void:`);
  s = s.replace('\tmove_and_slide()', '\tmove_and_slide()\n\tanimate(input != Vector2.ZERO)');
  if (mistakes.includes('die')) s = s.replace('\tvelocity = Vector3.ZERO', '\tvelocity = Vector3.ZERO\n\t$Body.scale = Vector3.ONE * 0.5');
  fs.writeFileSync(script, s);
  return dir;
}
