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

function fit(rect, aspect) {
  const width = Math.min(rect.width, rect.height * aspect);
  const height = width / aspect;
  return {x:rect.x + (rect.width-width)/2, y:rect.y + (rect.height-height)/2, width, height};
}

export function touchRegions(viewport, aspect, reserved) {
  const {width, height} = viewport;
  let left = 0, top = 0, right = width, bottom = height;
  for (const rect of reserved) {
    if (rect.height >= height-1) {
      if (rect.x === 0) left = Math.max(left,rect.width);
      else if (rect.x+rect.width >= width-1) right = Math.min(right,rect.x);
    }
    if (rect.width >= width-1) {
      if (rect.y === 0) top = Math.max(top,rect.height);
      else if (rect.y+rect.height >= height-1) bottom = Math.min(bottom,rect.y);
    }
  }
  const safe = {x:left, y:top, width:Math.max(0,right-left), height:Math.max(0,bottom-top)};
  if (width <= height) {
    const controlsHeight = Math.min(safe.height * 0.48, Math.max(245, Math.min(320, safe.height * 0.36)));
    const gap = Math.min(12,safe.height * 0.03);
    const upper = {...safe,height:safe.height-controlsHeight-gap};
    const controls = {...safe,y:bottom-controlsHeight,height:controlsHeight};
    return {frame:fit(upper,aspect), overlay:controls, regions:[controls]};
  }
  const gutter = Math.min(safe.width * 0.28, Math.max(142,Math.min(180,safe.width * 0.2)));
  const mid = {...safe,x:left+gutter,width:safe.width-2*gutter};
  const regions = [{...safe,width:gutter}, {...safe,x:right-gutter,width:gutter}];
  return {frame:fit(mid,aspect),overlay:safe,regions};
}

function inControlRegion(control, region, reserved) {
  const inset = Math.min(12,region.width/12,region.height/12);
  const bounds = {x:region.x+inset,y:region.y+inset,width:region.width-2*inset,height:region.height-2*inset};
  const local = {...control,x:control.x-bounds.x,y:control.y-bounds.y};
  const obstacles = reserved.map(rect=>({...rect,x:rect.x-bounds.x,y:rect.y-bounds.y}));
  const position = nearestClearPosition(local,bounds,obstacles);
  return position && {...position,x:position.x+bounds.x,y:position.y+bounds.y};
}

export function placeTouchControls(controls, regions, reserved) {
  const obstacles = [...reserved];
  return controls.map(control => {
    let best = null;
    let distance = Infinity;
    for (const region of regions) {
      const placed = inControlRegion(control,region,obstacles);
      if (!placed) continue;
      const next = (control.x-placed.x)**2 + (control.y-placed.y)**2;
      if (next < distance) {
        best = placed;
        distance = next;
      }
    }
    if (best) obstacles.push(best);
    return best;
  });
}

function applyRect(style, prefix, rect) {
  for (const [axis,value] of Object.entries(rect)) style.setProperty(prefix+axis, value+'px');
}

export function touchControlLayout(getEmulator, getKeyboardHelp, getTouchAspect = () => 0) {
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
    const emulator = getEmulator();
    const overlay = emulator?.virtualGamepad;
    if (!overlay) return;
    const viewport = {width: window.innerWidth, height: window.innerHeight};
    const aspect = getTouchAspect();
    const layout = aspect ? touchRegions(viewport,aspect,reserved) : null;
    if (layout) {
      applyRect(emulator.canvas.style,'--ether-frame-',layout.frame);
      applyRect(overlay.style,'--ether-pad-',layout.overlay);
    } else if (!reserved.length) {
      return;
    }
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
    const controls = measured.map(({rect}) => rect);
    const positions = layout ? placeTouchControls(controls,layout.regions,reserved) : positionControls(controls,viewport,reserved);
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
    if (!frame && (reserved.length || moved.size || getTouchAspect())) frame = window.requestAnimationFrame(apply);
  }

  return {
    schedule,
    update(value) {
      reserved = reservedRects(value);
      schedule();
    },
  };
}
