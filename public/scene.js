// Coordinates are measured on the uncropped painting, from the top left.
const painting = new URL('./art/night-shift.webp', import.meta.url).href;
const aspect = 1942 / 809;
const voices = {
  kick: [.20, .80, '#ff9858'], snare: [.253, .818, '#ff659e'],
  hat: [.313, .83, '#ffe6a0'], stamp: [.121, .786, '#ff895c'],
  printer: [.87, .49, '#aaffe0'], bass: [.599, .83, '#ffc467'],
  keys: [.799, .755, '#72f9ff'],
};
const joints = {
  rhythm: [.226, .697, .170, .215, '#ffab91'],
  melody: [.612, .696, .096, .164, '#ffe4a9'],
  double: [.706, .488, .097, .138, '#66ffff'],
};
const modeColors = { house: '#ffa560', acid: '#bdff55', breaks: '#ff78d2' };
const unit = (n, fallback = .5) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;

function layer(parent, className) {
  const node = document.createElement('div');
  node.className = className;
  parent.append(node);
  return node;
}

// A displacement field flexes each painted wrist into its sleeve. Uniforms are
// in illustration space, so an iPhone crop and a desktop frame have the same rig.
function makeRenderer(canvas, image) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  const shaders = [];
  let mesh, texture;
  function dispose() {
    gl.deleteBuffer(mesh || null);
    gl.deleteTexture(texture || null);
    gl.deleteProgram(program);
    shaders.forEach(shader => gl.deleteShader(shader));
  }
  function attach(type, source) {
    const shader = gl.createShader(type);
    shaders.push(shader);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  try {
    attach(gl.VERTEX_SHADER, `
      attribute vec2 p;
      varying vec2 uv;
      void main() {
        uv = vec2(.5 + .5*p.x, .5 - .5*p.y);
        gl_Position = vec4(p, 0., 1.);
      }`);
    attach(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec2 uv;
      uniform sampler2D poster;
      uniform vec4 rig[3];
      uniform vec2 moveBy[3];
      void main() {
        vec2 source = uv;
        for (int i = 0; i < 3; i++) {
          vec2 q = (uv - rig[i].xy - moveBy[i]) / rig[i].zw;
          float w = 1. - smoothstep(.22, 1., length(q));
          source -= w * moveBy[i];
        }
        gl_FragColor = texture2D(poster, source);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Scene shader unavailable');
    gl.useProgram(program);
    mesh = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    gl.uniform4fv(gl.getUniformLocation(program, 'rig[0]'), Object.values(joints).flatMap(j => j.slice(0, 4)));
    const motion = gl.getUniformLocation(program, 'moveBy[0]');
    return {
      draw(values) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2fv(motion, values);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }, dispose,
    };
  } catch {
    dispose();
    return null;
  }
}

export function mountScene(el) {
  const pad = el.closest('.performance')?.querySelector('.pad');
  const guide = pad?.querySelector('.guide');
  const world = layer(el, 'scene-world');
  world.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  canvas.className = 'scene-paint';
  world.append(canvas);
  const wash = layer(world, 'scene-wash');
  const lights = {};
  function light(x, y, color, type) {
    const node = layer(world, 'scene-light ' + type);
    Object.assign(node.style, { left: x * 100 + '%', top: y * 100 + '%', color });
    return node;
  }
  for (const [voice, [x, y, color]] of Object.entries(voices)) {
    lights[voice] = { node: light(x, y, color, 'machine-led'), level: 0 };
  }
  const hands = Object.fromEntries(Object.entries(joints).map(([role, [x, y, , , color]]) =>
    [role, { node: light(x, y, color, 'hand-light'), x: 0, y: 0, targetX: 0, targetY: 0, down: false }]
  ));
  const echoHalo = light(.709, .414, '#36faf7', 'echo-halo');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const values = new Float32Array(6);
  let renderer = null, raf = 0, disposed = false, previous = 0, bpm = 120;
  const image = new Image();
  function wake() {
    if (!disposed && !raf && !document.hidden) raf = requestAnimationFrame(draw);
  }
  function size() {
    const w = Math.max(el.clientWidth, el.clientHeight * aspect);
    const h = w / aspect;
    world.style.width = w + 'px';
    world.style.height = h + 'px';
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75, 1942 / Math.max(1, w));
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    wake();
  }
  function draw(now) {
    raf = 0;
    const dt = Math.min(80, Math.max(4, now - previous));
    previous = now;
    const ease = motion.matches ? 1 : 1 - Math.exp(-dt / 43);
    const decay = Math.exp(-dt / (motion.matches ? 55 : 17000 / bpm));
    let active = false, strongest = 0;
    for (const v of Object.values(lights)) {
      v.level *= decay;
      if (v.level < .009) v.level = 0;
      strongest = Math.max(strongest, v.level);
      v.node.style.opacity = v.level * (motion.matches ? .42 : .95);
      active ||= v.level > 0;
    }
    wash.style.opacity = motion.matches ? 0 : strongest * .17;
    // A machine hit also articulates the resting hand during keyboard play and
    // automatic accompaniment. An active finger takes over its own wrist.
    const drum = Math.max(lights.kick.level, lights.snare.level, lights.stamp.level, .4 * lights.hat.level);
    const note = Math.max(lights.keys.level, lights.bass.level);
    let i = 0;
    for (const [role, h] of Object.entries(hands)) {
      const strike = !h.down && role !== 'double' ? (role === 'rhythm' ? drum : note) * .022 : 0;
      const tx = motion.matches ? 0 : h.targetX;
      const ty = motion.matches ? 0 : h.targetY + strike;
      h.x += (tx - h.x) * ease;
      h.y += (ty - h.y) * ease;
      if (Math.abs(tx - h.x) < .00015) h.x = tx;
      if (Math.abs(ty - h.y) < .00015) h.y = ty;
      active ||= h.x !== tx || h.y !== ty;
      values[i++] = h.x;
      values[i++] = h.y;
      const [x, y] = joints[role];
      h.node.style.left = (x + h.x) * 100 + '%';
      h.node.style.top = (y + h.y) * 100 + '%';
      h.node.style.opacity = h.down ? (motion.matches ? .38 : .87) : 0;
      if (role === 'double') echoHalo.style.opacity = h.down ? (motion.matches ? .12 : .40) : 0;
    }
    renderer?.draw(values);
    if (active) wake();
  }
  // The poster and the instrument/hand lights also work without a GPU context.
  function initRenderer() {
    if (disposed || !image.naturalWidth) return;
    renderer = makeRenderer(canvas, image);
    canvas.style.visibility = renderer ? 'visible' : 'hidden';
    wake();
  }
  function lost(event) {
    event.preventDefault();
    canvas.style.visibility = 'hidden';
    renderer = null;
  }
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', initRenderer);
  image.onload = initRenderer;
  image.src = painting;
  const observer = new ResizeObserver(size);
  observer.observe(el);
  motion.addEventListener('change', wake);
  document.addEventListener('visibilitychange', wake);
  size();
  function pose(role, x, y, down) {
    if (disposed || !Object.hasOwn(hands, role)) return;
    if (down && role !== 'double' && guide && pad.classList.contains('demonstrating')) {
      guide.style.setProperty('--demo-x', unit(x) * 100 + '%');
      guide.style.setProperty('--demo-y', unit(y) * 100 + '%');
    }
    const h = hands[role];
    h.down = !!down;
    h.targetX = down ? (unit(x) - .5) * .058 : 0;
    h.targetY = down ? (unit(y) - .52) * .093 + .010 : 0;
    wake();
  }
  return {
    hit(voice, vel = 1) {
      if (disposed || !Object.hasOwn(lights, voice)) return;
      const v = lights[voice];
      v.level = Math.max(v.level, unit(vel, 1));
      wake();
    },
    hand: pose,
    echo(x, y, down) { pose('double', x, y, down); },
    tempo(value) { if (Number.isFinite(value)) bpm = Math.min(240, Math.max(40, value)); },
    mode(setId) { wash.style.color = modeColors[setId] || modeColors.house; },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      motion.removeEventListener('change', wake);
      document.removeEventListener('visibilitychange', wake);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', initRenderer);
      image.onload = null;
      renderer?.dispose();
      world.remove();
    },
  };
}
