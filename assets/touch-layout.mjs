// Measurements and reservations are both relative to the player viewport.
export function reservedRects(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5).filter(rect => rect &&
    [rect.x, rect.y, rect.width, rect.height].every(n => Number.isFinite(n) && n >= 0) &&
    rect.width > 0 && rect.height > 0);
}

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

function nearestClearPosition(rect, viewport, obstacles) {
  const maxX = viewport.width - rect.width;
  const maxY = viewport.height - rect.height;
  if (maxX < 0 || maxY < 0) return null;
  const clamp = (value, max) => Math.max(0, Math.min(max, value));
  const xs = new Set([clamp(rect.x, maxX), 0, maxX]);
  const ys = new Set([clamp(rect.y, maxY), 0, maxY]);
  for (const obstacle of obstacles) {
    xs.add(clamp(obstacle.x - rect.width, maxX));
    xs.add(clamp(obstacle.x + obstacle.width, maxX));
    ys.add(clamp(obstacle.y - rect.height, maxY));
    ys.add(clamp(obstacle.y + obstacle.height, maxY));
  }
  let best = null;
  let distance = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const candidate = { ...rect, x, y };
      const nextDistance = (x - rect.x) ** 2 + (y - rect.y) ** 2;
      if (nextDistance >= distance || obstacles.some(area => overlaps(candidate, area))) continue;
      best = candidate;
      distance = nextDistance;
    }
  }
  return best;
}

export function positionControls(controls, viewport, reserved) {
  if (!reserved.length) return controls;
  const clear = controls.map(control =>
    control.x >= 0 && control.y >= 0 && control.x + control.width <= viewport.width &&
    control.y + control.height <= viewport.height && !reserved.some(area => overlaps(control, area)));

  const obstacles = [...reserved, ...controls.filter((_, index) => clear[index])];
  return controls.map((control, index) => {
    if (clear[index]) return control;
    const placed = nearestClearPosition(control, viewport, obstacles);
    if (placed) obstacles.push(placed);
    return placed;
  });
}

export function touchControlLayout(getEmulator, getKeyboardHelp) {
  let reserved = [];
  let frame = 0;
  const moved = new Map();

  function apply() {
    frame = 0;
    if (moved.size) {
      for (const [node, original] of moved) {
        node.style.transitionProperty = 'none';
        node.style.translate = original.translate;
        node.style.visibility = original.visibility;
      }
      // Measure the stock positions without animating back through a
      // reserved area when the layout changes repeatedly during rotation.
      document.documentElement.getBoundingClientRect();
      for (const [node, original] of moved) node.style.transitionProperty = original.transitionProperty;
      moved.clear();
    }
    if (!reserved.length) return;

    const emulator = getEmulator();
    const overlay = emulator?.virtualGamepad;
    if (!overlay) return;
    // The stock runtime groups controls by screen edge. Its direct group
    // children are the buttons, whole directional pads, and analog zones.
    const nodes = Array.from(overlay.children).flatMap(group => Array.from(group.children));
    if (emulator.elements?.menuToggle) nodes.push(emulator.elements.menuToggle);
    const help = getKeyboardHelp();
    if (help) nodes.push(help);

    const measured = nodes.flatMap(node => {
      const { left:x, top:y, width, height } = node.getBoundingClientRect();
      return width > 0 && height > 0 ? [{node,rect:{x,y,width,height}}] : [];
    });
    const positions = positionControls(measured.map(({rect}) => rect), {
      width: window.innerWidth, height: window.innerHeight,
    }, reserved);
    measured.forEach(({node,rect}, index) => {
      const position = positions[index];
      if (position === rect) return;
      moved.set(node, {
        translate: node.style.translate,
        transitionProperty: node.style.transitionProperty,
        visibility: node.style.visibility,
      });
      if (position) {
        node.style.transitionProperty = 'none';
        node.style.translate = (position.x - rect.x) + 'px ' + (position.y - rect.y) + 'px';
      } else {
        // A fully reserved viewport cannot fit the control. Restore it when
        // the next layout leaves room, without covering host controls.
        node.style.visibility = 'hidden';
      }
    });
  }

  function schedule() {
    if (!frame && (reserved.length || moved.size)) frame = window.requestAnimationFrame(apply);
  }

  return {
    schedule,
    update(value) {
      reserved = reservedRects(value);
      schedule();
    },
  };
}
