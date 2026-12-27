// A tiny 3D renderer for boxes, with no libraries. It is copied as text into the
// report and the playable page, so it must not use anything from outside itself.
export function makeView(canvas) {
  const gl = canvas.getContext('webgl', { antialias: true });
  if (!gl) return null;
  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec3 p,n;uniform mat4 m;uniform vec3 o,s;varying vec3 vn,vp;void main(){vp=p*s+o;vn=n;gl_Position=m*vec4(vp,1.);}'));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, 'precision mediump float;varying vec3 vn,vp;uniform vec4 c;uniform vec3 eye;void main(){float l=.55+.45*max(0.,dot(vn,normalize(vec3(.4,.9,.5))));vec2 g=abs(fract(vp.xz+.001)-.5);float e=vn.y>.5?1.-.07*step(.47,max(g.x,g.y)):1.;float f=clamp((distance(vp,eye)-18.)/40.,0.,1.);gl_FragColor=vec4(mix(c.rgb*l*e,vec3(.1,.13,.16),f)*c.a,c.a);}'));
  gl.linkProgram(prog); gl.useProgram(prog);
  const v = [];
  for (const [ax, up, right] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) for (const side of [0, 1]) {
    const n = [0, 0, 0]; n[ax] = side * 2 - 1;
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { const p = [0, 0, 0]; p[ax] = side; p[up] = a; p[right] = b; v.push(...p, ...n); }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  for (const [name, at] of [['p', 0], ['n', 12]]) { const l = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, at); }
  const u = (n) => gl.getUniformLocation(prog, n), um = u('m'), uo = u('o'), us = u('s'), uc = u('c'), ue = u('eye');
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const COLORS = { ground: [0.36, 0.55, 0.45], wall: [0.42, 0.45, 0.5], mover: [0.35, 0.55, 0.8], lava: [0.95, 0.35, 0.15], bounce: [0.85, 0.45, 0.85], door: [0.6, 0.4, 0.22], goal: [1, 0.85, 0.3, 0.55], player: [0.95, 0.95, 0.9], coin: [1, 0.8, 0.2], key: [1, 0.95, 0.5], spikeball: [0.9, 0.25, 0.3], mark: [1, 0.3, 0.3], shadow: [0, 0, 0, 0.35] };
  let cam = null;
  const box = (kind, x, y, z, w, h, d) => { const c = COLORS[kind] || [0.6, 0.6, 0.6]; gl.uniform3f(uo, x, y, z); gl.uniform3f(us, w, h, d); gl.uniform4f(uc, c[0], c[1], c[2], c[3] || 1); gl.drawArrays(gl.TRIANGLES, 0, 36); };
  return {
    lost: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
    // f: { boxes: [[kind,x,y,z,w,h,d]], things: [[kind,x,y,z]], p: [x,y,z] }
    draw(f, snap) {
      const w = canvas.width, h = canvas.height, [px, py, pz] = f.p, [pr, ph] = f.size ?? [0.3, 1.2], want = [px, Math.max(py, -4), pz];
      if (!cam || snap) cam = want; else cam = cam.map((c, i) => c + (want[i] - c) * 0.18);
      gl.viewport(0, 0, w, h); gl.clearColor(0.1, 0.13, 0.16, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // Look from behind and above, with north away from the camera.
      const eye = [cam[0], cam[1] + 6.5, cam[2] + 8.5], tilt = Math.atan2(5.5, 8.5), s = Math.sin(tilt), c = Math.cos(tilt), k = 1 / Math.tan(0.5), near = 0.1, far = 90;
      const a = (far + near) / (near - far), b = (2 * far * near) / (near - far), vy = -(c * eye[1] - s * eye[2]), vz = -(s * eye[1] + c * eye[2]);
      gl.uniformMatrix4fv(um, false, new Float32Array([k * h / w, 0, 0, 0, 0, k * c, a * s, -s, 0, -k * s, a * c, -c, -eye[0] * k * h / w, k * vy, a * vz + b, -vz]));
      gl.uniform3f(ue, ...eye);
      for (const q of f.boxes) if (q[0] !== 'goal') box(...q);
      for (const [kind, x, y, z] of f.things) { const r = kind === 'spikeball' ? 0.35 : 0.18; box(kind, x - r, y - r, z - r, r * 2, r * 2, r * 2); }
      box('player', px - pr, py, pz - pr, pr * 2, ph, pr * 2);
      // A shadow on whatever is below, which is what makes jumps readable.
      let top = null;
      for (const [kind, x, y, z, bw, bh, bd] of f.boxes) if (kind !== 'goal' && px > x && px < x + bw && pz > z && pz < z + bd && y + bh <= py + 0.05 && (top === null || y + bh > top)) top = y + bh;
      if (top !== null) box('shadow', px - pr, top + 0.01, pz - pr, pr * 2, 0.02, pr * 2);
      for (const q of f.boxes) if (q[0] === 'goal') box(...q);
    },
  };
}
