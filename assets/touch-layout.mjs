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

// Safari can expose a layout viewport wider than the visible area. Use the
// intersection in frame coordinates so controls do not inherit that width.
export function visibleTouchViewport(layout, visual, surface) {
  const x = Math.max(0,visual?.offsetLeft || 0,surface?.left || 0);
  const y = Math.max(0,visual?.offsetTop || 0,surface?.top || 0);
  const right = Math.min(layout.width, visual?.width > 0 ? (visual.offsetLeft || 0)+visual.width : Infinity,
    surface?.width > 0 ? surface.right : Infinity);
  const bottom = Math.min(layout.height, visual?.height > 0 ? (visual.offsetTop || 0)+visual.height : Infinity,
    surface?.height > 0 ? surface.bottom : Infinity);
  return {x,y,width:Math.max(0,right-x),height:Math.max(0,bottom-y)};
}

function offsetRect(rect, x, y) {
  return {...rect,x:rect.x+x,y:rect.y+y};
}

function localReservations(reserved, viewport) {
  return reserved.flatMap(rect => {
    const x = Math.max(0,rect.x-viewport.x);
    const y = Math.max(0,rect.y-viewport.y);
    const width = Math.min(viewport.width,rect.x+rect.width-viewport.x)-x;
    const height = Math.min(viewport.height,rect.y+rect.height-viewport.y)-y;
    return width > 0 && height > 0 ? [{x,y,width,height}] : [];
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
    const controlsHeight = Math.min(safe.height * 0.48, Math.max(276, Math.min(316, safe.height * 0.36)));
    const gap = Math.min(14,safe.height * 0.03);
    const frameInset = safe.width >= 600 ? 12 : 0;
    const frame = fit({...safe,x:left+frameInset,width:safe.width-2*frameInset,height:safe.height-controlsHeight-gap},aspect);
    // Center the full composition so the fitted picture and controls stay
    // adjacent even when a wide display leaves spare portrait height.
    frame.y = top + (safe.height-frame.height-gap-controlsHeight)/2;
    const controls = {...safe,y:frame.y+frame.height+gap,height:controlsHeight};
    return {frame,overlay:controls,regions:[controls],portrait:true};
  }
  const gutter = Math.min(safe.width * 0.29, Math.max(160,Math.min(190,safe.width * 0.21)));
  const mid = {...safe,x:left+gutter,width:safe.width-2*gutter};
  const regions = [{...safe,width:gutter}, {...safe,x:right-gutter,width:gutter}];
  return {frame:fit(mid,aspect),overlay:safe,regions,portrait:false};
}

const sideMargin = 24;
const controlGap = 8;
const auxiliaryPairs = [["select","start"],["speed_fast","speed_slow"]];

// The pinned player groups its controls by side. Keep each cluster's shapes and
// touch handlers intact and give the auxiliary actions their own centered rows.
export function portraitControls(controls, region) {
  const preferences = controls.map(({rect})=>({...rect}));
  const left = controls.filter(control=>control.group==="left" && !control.shoulder);
  const right = controls.filter(control=>control.group==="right" && !control.shoulder);
  const shoulders = controls.filter(control=>control.shoulder);
  const top = region.y+12;
  const mainTop = top+(shoulders.length ? Math.max(...shoulders.map(({rect})=>rect.height))+12 : 0);
  let mainBottom = mainTop;
  const set = (control,x,y) => {
    preferences[controls.indexOf(control)] = {...control.rect,x,y};
  };

  for (const [side, cluster] of [["left",left],["right",right]]) {
    if (!cluster.length) continue;
    const minX = Math.min(...cluster.map(({rect})=>rect.x));
    const maxX = Math.max(...cluster.map(({rect})=>rect.x+rect.width));
    const minY = Math.min(...cluster.map(({rect})=>rect.y));
    const dX = side==="left" ? region.x+sideMargin-minX : region.x+region.width-sideMargin-maxX;
    for (const control of cluster) {
      const y = mainTop+control.rect.y-minY;
      set(control,control.rect.x+dX,y);
      mainBottom = Math.max(mainBottom,y+control.rect.height);
    }
  }

  for (const side of ["left","right"]) {
    const cluster = shoulders.filter(control=>control.group===side);
    let x = side==="left" ? region.x+sideMargin : region.x+region.width-sideMargin;
    for (const control of cluster) {
      if (side==="right") x-=control.rect.width;
      set(control,x,top);
      x += side==="left" ? control.rect.width+10 : -10;
    }
  }

  let rowY = mainBottom+12;
  for (const pair of auxiliaryPairs) {
    const row = pair.map(id=>controls.find(control=>control.id===id)).filter(Boolean);
    if (!row.length) continue;
    const gap = 14;
    const width = row.reduce((sum,control)=>sum+control.rect.width,0)+(row.length-1)*gap;
    let x = region.x+(region.width-width)/2;
    for (const control of row) {
      set(control,x,rowY);
      x += control.rect.width+gap;
    }
    rowY += Math.max(...row.map(({rect})=>rect.height))+10;
  }
  return preferences;
}

function inControlRegion(control, region, reserved, regionIndex, portrait) {
  const inset = Math.min(12,region.width/12,region.height/12);
  const left = portrait || regionIndex===0 ? sideMargin : 6;
  const right = portrait || regionIndex===1 ? sideMargin : 6;
  const bounds = {x:region.x+left,y:region.y+inset,width:region.width-left-right,height:region.height-2*inset};
  const local = {...control,x:control.x-bounds.x,y:control.y-bounds.y};
  const obstacles = reserved.map(rect=>({...rect,x:rect.x-bounds.x,y:rect.y-bounds.y}));
  const position = nearestClearPosition(local,bounds,obstacles);
  return position && {...position,x:position.x+bounds.x,y:position.y+bounds.y};
}

export function placeTouchControls(controls, regions, reserved) {
  function place(order) {
    const obstacles = [...reserved];
    const positions = Array(controls.length).fill(null);
    for (const index of order) {
      const control = controls[index];
      let best = null;
      let distance = Infinity;
      for (const [regionIndex, region] of regions.entries()) {
        const placed = inControlRegion(control,region,obstacles,regionIndex,regions.length===1);
        if (!placed) continue;
        const next = (control.x-placed.x)**2 + (control.y-placed.y)**2;
        if (next < distance) {
          best = placed;
          distance = next;
        }
      }
      if (!best) continue;
      positions[index] = best;
      obstacles.push({
        x:best.x-controlGap, y:best.y-controlGap,
        width:best.width+2*controlGap, height:best.height+2*controlGap,
      });
    }
    return positions;
  }

  const order = controls.map((_,index)=>index);
  const preferred = place(order);
  if (preferred.every(Boolean)) return preferred;

  // Leave room for the largest surfaces first when the stock order crowds
  // them out. Smaller buttons can fit in the remaining gaps.
  const area = index => controls[index].width*controls[index].height;
  const packed = place(order.sort((a,b)=>area(b)-area(a)));
  if (packed.every(Boolean)) return packed;

  const crowded = order.filter(index=>!packed[index]);
  const rebalanced = place([...crowded,...order.filter(index=>packed[index])]);
  return [preferred,packed,rebalanced].reduce((best,positions)=>
    positions.filter(Boolean).length > best.filter(Boolean).length ? positions : best);
}

function applyRect(node, prefix, rect) {
  const parent = node.offsetParent?.getBoundingClientRect();
  const local = offsetRect(rect, -(parent?.left || 0), -(parent?.top || 0));
  for (const [axis,value] of Object.entries(local)) node.style.setProperty(prefix+axis, value+'px');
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
    let layout;
    if (aspect) {
      const root = document.documentElement;
      const visible = visibleTouchViewport({
        width:Math.min(viewport.width,root.clientWidth || viewport.width),
        height:Math.min(viewport.height,root.clientHeight || viewport.height),
      },window.visualViewport,emulator.elements?.parent?.getBoundingClientRect());
      const relative = touchRegions(visible,aspect,localReservations(reserved,visible));
      const fromLocal = rect => offsetRect(rect,visible.x,visible.y);
      layout = {...relative,frame:fromLocal(relative.frame),overlay:fromLocal(relative.overlay),
        regions:relative.regions.map(fromLocal)};
      applyRect(emulator.canvas,'--ether-frame-',layout.frame);
      applyRect(overlay,'--ether-pad-',layout.overlay);
    } else if (!reserved.length) {
      return;
    }
    // The stock runtime groups controls by screen edge. Its direct group
    // children are the buttons, whole directional pads, and analog zones.
    const nodes = Array.from(overlay.children).flatMap(group => {
      const side = group.classList?.contains("ejs_virtualGamepad_left") ? "left" :
        group.classList?.contains("ejs_virtualGamepad_right") ? "right" : "center";
      return Array.from(group.children).map(node=>({node,group:side}));
    });
    if (emulator.elements?.menuToggle) nodes.push({node:emulator.elements.menuToggle});
    const help = getKeyboardHelp();
    if (help) nodes.push({node:help});

    const measured = nodes.flatMap(({node,group}) => {
      // The runtime's directional wrapper has zero height. Moving the
      // actual touch surface preserves its absolute containing block.
      const target = node.querySelector?.(".ejs_dpad_main") ?? node;
      const stick = node.querySelector?.(".nipple > .back");
      if (stick) {
        // The painted ring has a size, while the stick's input wrapper does
        // not. Preserve the group's coordinate system when moving the wrapper.
        node.classList.add("ether-stick-zone");
        const collection = window.nipplejs?.factory?.find(({options})=>options.zone===node);
        // Static sticks otherwise cache their center before we move them.
        if (collection) collection.options.dynamicPage = true;
      }
      const { left:x, top:y, width, height } = (stick ?? target).getBoundingClientRect();
      const id = Array.from(node.classList || []).find(name=>name.startsWith("b_"))?.slice(2);
      const shoulder = Boolean(id && /^(?:l|r)[12]?$/.test(id));
      return width > 0 && height > 0 ? [{node:target,group,id,shoulder,rect:{x,y,width,height}}] : [];
    });
    const controls = layout?.portrait ? portraitControls(measured,layout.overlay) : measured.map(({rect}) => rect);
    const positions = layout ? placeTouchControls(controls,layout.regions,reserved) : positionControls(controls,viewport,reserved);
    measured.forEach(({node,rect}, index) => {
      const position = positions[index];
      if (position === rect) return;
      moved.set(node, {
        translate: node.style.translate,
        transitionProperty: node.style.transitionProperty,
        visibility: node.style.visibility,
      });
      node.style.transitionProperty = 'none';
      if (position) {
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
