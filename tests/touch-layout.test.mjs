import assert from 'node:assert/strict';
import { test } from 'node:test';
import { positionControls, reservedRects, touchControlLayout, touchRegions, placeTouchControls, portraitControls, visibleTouchViewport } from '../assets/touch-layout.mjs';

const viewport = {width: 730, height: 320};
const menu = {x: 660, y: 0, width: 70, height: 54};
const top = {x: 0, y: 0, width: 730, height: 12};
const right = {x: 718, y: 0, width: 12, height: 320};
const shoulder = {x: 664, y: 16, width: 49, height: 31};
const dpad = {x: 20, y: 133, width: 120, height: 120};

const overlaps = (a,b) =>
  a.x < b.x+b.width && a.x+a.width > b.x &&
  a.y < b.y+b.height && a.y+a.height > b.y;

test('reservations move the overlapping shoulder while keeping the pad in place', () => {
  const controls = [shoulder,dpad];
  assert.equal(positionControls(controls,viewport,[]),controls);
  const reservations = [top,right,menu];
  const [moved,unchanged] = positionControls(controls,viewport,reservations);
  assert.equal(unchanged,dpad);
  assert.notDeepEqual(moved,shoulder);
  assert(moved && ![...reservations,dpad].some(area=>overlaps(moved,area)));
});

test('reserved rectangles are bounded and fully obstructed controls have no placement', () => {
  const wrong = {x: -1, y: 0, width: 40, height: 40};
  const empty = {x: 0, y: 0, width: 0, height: 40};
  const invalid = {x: 0, y: Infinity, width: 40, height: 40};
  assert.deepEqual(reservedRects([wrong,empty,invalid,menu]),[menu]);
  assert.equal(reservedRects(Array(10).fill(menu)).length,5);
  assert.deepEqual(positionControls([shoulder],viewport,[{x:0,y:0,...viewport}]),[null]);
});

test('replacement layout and clearing both restore stock control styles', t => {
  const frames = [];
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis,'window');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{
    innerWidth:viewport.width, innerHeight:viewport.height,
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
  }});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    documentElement:{getBoundingClientRect() {}},
  }});
  t.after(()=>{
    if (previousWindow) Object.defineProperty(globalThis,'window',previousWindow);
    else delete globalThis.window;
    if (previousDocument) Object.defineProperty(globalThis,'document',previousDocument);
    else delete globalThis.document;
  });

  const style = {translate:'',transitionProperty:'',visibility:''};
  const node = {
    style,
    getBoundingClientRect() {
      assert.equal(style.translate,'','measure from the unmodified layout');
      return {left:shoulder.x,top:shoulder.y,width:shoulder.width,height:shoulder.height};
    },
  };
  const wrapper = {querySelector(selector) {
    return selector === '.ejs_dpad_main' ? node : null;
  }};
  const emulator = {virtualGamepad:{children:[{children:[wrapper]}]}};
  const layout = touchControlLayout(()=>emulator,()=>null);
  layout.update([menu]);
  frames.shift()();
  assert.notEqual(style.translate,'');
  layout.update([{x:0,y:0,...viewport}]);
  frames.shift()();
  assert.equal(style.visibility,'hidden');
  layout.update([]);
  frames.shift()();
  assert.deepEqual(style,{translate:'',transitionProperty:'',visibility:''});
  const stickZone = {
    style:{...style},
    classList:{add() {}},
    querySelector:selector=>selector === '.nipple > .back' ? node : null,
    getBoundingClientRect() { return {width:0,height:0}; },
  };
  const collection = {options:{zone:stickZone}};
  window.nipplejs = {factory:[collection]};
  emulator.virtualGamepad.children[0].children = [stickZone];
  layout.update([menu]);
  frames.shift()();
  assert.notEqual(stickZone.style.translate,'');
  assert.equal(node.style.translate,'','move the stick input wrapper and the rendered ring together');
  assert.equal(collection.options.dynamicPage,true);

});

test('portrait phone and tablet keep the full framebuffer above all controls', () => {
  for (const viewport of [{width:390,height:760},{width:834,height:1112}]) {
    const menu = {x:viewport.width-70,y:28,width:60,height:54};
    const safe = [
      {x:0,y:0,width:viewport.width,height:24},
      {x:0,y:viewport.height-22,width:viewport.width,height:22},
      menu,
    ];
    const layout = touchRegions(viewport,160/144,safe);
    const [controls] = layout.regions;
    assert.equal(layout.frame.width/layout.frame.height,160/144);
    assert(Math.abs(layout.frame.x+layout.frame.width/2-viewport.width/2) < 1e-6);
    assert(layout.frame.y>=24 && layout.frame.y+layout.frame.height<controls.y);
    const y = controls.y+48;
    const placed = placeTouchControls([
      {x:8,y,width:112,height:112}, {x:viewport.width-56,y,width:48,height:48},
      {x:viewport.width-112,y:y+24,width:48,height:48},
      ...Array.from({length:4},(_,i)=>({x:viewport.width/2-116+i*58,y:viewport.height-45,width:54,height:31})),
    ],layout.regions,safe);
    assert(placed.every(Boolean));
    placed.forEach((control,index) => {
      assert(control.y>=controls.y && control.y+control.height<=controls.y+controls.height);
      assert(![...safe,...placed.slice(0,index),layout.frame].some(area=>overlaps(area,control)));
    });
  }
});

test('short landscape confines every virtual input to the two side gutters', () => {
  const viewport = {width:780,height:360};
  const safe = [{x:0,y:0,width:12,height:360},{x:700,y:8,width:72,height:52}];
  const layout = touchRegions(viewport,4/3,safe);
  const original = [
    {x:15,y:179,width:112,height:112},
    {x:720,y:18,width:47,height:34},
    {x:650,y:170,width:52,height:52},
    {x:700,y:205,width:52,height:52},
    ...Array.from({length:4},(_,i)=>({x:285+i*58,y:315,width:52,height:31})),
  ];
  const placed = placeTouchControls(original,layout.regions,safe);
  assert(placed.every(Boolean));
  for (const control of placed) {
    assert(layout.regions.some(region=>control.x>=region.x && control.x+control.width<=region.x+region.width));
    assert(![layout.frame,...safe].some(area=>overlaps(area,control)));
  }
});

test('phone portrait pins shoulder and thumb controls to the same cluster and centers two auxiliary rows', () => {
  const viewport = {width:390,height:844};
  const safe = [
    {x:0,y:0,width:390,height:47},
    {x:0,y:809,width:390,height:35},
    {x:0,y:0,width:6,height:844},
    {x:386,y:0,width:4,height:844},
  ];
  const layout = touchRegions(viewport,240/160,safe);
  const [region] = layout.regions;
  assert(Math.abs(region.y-layout.frame.y-layout.frame.height-14) < 1e-6);
  assert(Math.abs((layout.frame.y-47)-(809-region.y-region.height)) < 1e-6);
  const controls = [
    {id:'l',group:'left',shoulder:true,rect:{x:12,y:550,width:50,height:31}},
    {id:'r',group:'right',shoulder:true,rect:{x:330,y:550,width:50,height:31}},
    {id:'dpad',group:'left',rect:{x:10,y:640,width:125,height:125}},
    {id:'a',group:'right',rect:{x:337,y:680,width:50,height:50}},
    {id:'b',group:'right',rect:{x:265,y:710,width:50,height:50}},
    ...['speed_fast','select','start','speed_slow'].map((id,i)=>({
      id,group:'center',rect:{x:80+55*i,y:766,width:50,height:31},
    })),
  ];
  const targets = portraitControls(controls,region);
  const placed = placeTouchControls(targets,layout.regions,safe);
  assert.deepEqual(placed.map(rect=>Object.values(rect).map(Math.round)),targets.map(rect=>Object.values(rect).map(Math.round)));
  const [l,r,pad,a,b,fast,select,start,slow] = placed;
  assert(Math.abs((pad.y-l.y)-(Math.min(a.y,b.y)-r.y)) < 1e-6);
  assert(Math.abs(pad.y-l.y-l.height-12) < 1e-6);
  assert.equal(pad.x,6+24);
  assert.equal(a.x+a.width,390-4-24);
  assert.equal(select.y,start.y);
  assert.equal(fast.y,slow.y);
  assert.equal(start.x-select.x-select.width,14);
  assert.equal(slow.x-fast.x-fast.width,14);
  assert.equal(fast.y-start.y-start.height,10);
  for (const [first,last] of [[select,start],[fast,slow]]) {
    assert.equal((first.x+last.x+last.width)/2,region.x+region.width/2);
  }
});

test('a wider Safari layout viewport cannot crop the Game Boy framebuffer or steal its control margins', () => {
  const layoutViewport = {width:1048,height:1280};
  const visualViewport = {width:1024,height:1280,offsetLeft:12,offsetTop:0};
  const containingSurface = {left:0,top:0,right:1048,bottom:1280,width:1048,height:1280};
  const visible = visibleTouchViewport(layoutViewport,visualViewport,containingSurface);
  assert.deepEqual(visible,{x:12,y:0,width:1024,height:1280});
  const layout = touchRegions(visible,160/144,[]);
  assert.equal(layout.frame.x,12);
  assert.equal(layout.frame.width,1000);
  assert.equal(layout.frame.height,900);
  assert(layout.frame.y+layout.frame.height<layout.overlay.y);
  const [dpad] = placeTouchControls([{x:10,y:layout.overlay.y+40,width:125,height:125}],layout.regions,[]);
  assert.equal(dpad.x+visible.x,36); // actual visible viewport starts at 12
});

for (const viewport of [{width:360,height:640},{width:790,height:340},{width:800,height:1120}]) {
  test(`dense analog pad keeps every control eight pixels apart at ${viewport.width}×${viewport.height}`, () => {
    const {width,height} = viewport;
    const safe = [{x:width-66,y:0,width:66,height:52},{x:0,y:height-18,width,height:18}];
    const layout = touchRegions(viewport,4/3,safe);
    const bottom = layout.overlay.y+layout.overlay.height;
    // Measurements from the pinned pad CSS, relative to the overlay bottom.
    const controls = [
      ['l','center',10,-290,52,33,true], ['r','center',width-62,-290,52,33,true],
      ['z','center',10,-250,52,33], ['start','center',width/2-32,-50,52,33],
      ['speed_fast','center',width/2-97,10,52,33], ['speed_slow','center',width/2+33,10,52,33],
      ['stick','left',22.5,-100,100,100], ['dpad','left',22.5,-225,100,100],
      ['b','right',width-150,-85,52,52], ['a','right',width-100,-30,52,52],
      ['cu','right',width-115,-245,52,52], ['cd','right',width-115,-165,52,52],
      ['cl','right',width-155,-205,52,52], ['cr','right',width-75,-205,52,52],
    ].map(([id,group,x,dy,width,height,shoulder])=>({id,group,shoulder,rect:{x,y:bottom+dy,width,height}}));
    const targets = layout.portrait ? portraitControls(controls,layout.overlay) : controls.map(({rect})=>rect);
    const placed = placeTouchControls(targets,layout.regions,safe);
    for (const [index,control] of placed.entries()) {
      assert.ok(control,`${controls[index].id} must remain reachable`);
      assert(layout.regions.some(region=>control.x>=region.x && control.y>=region.y &&
        control.x+control.width<=region.x+region.width && control.y+control.height<=region.y+region.height));
      assert(![layout.frame,...safe].some(area=>overlaps(area,control)));
      for (const other of placed.slice(0,index)) {
        const distance = Math.max(other.x-control.x-control.width,control.x-other.x-other.width,
          other.y-control.y-control.height,control.y-other.y-other.height);
        assert(distance >= 8-1e-6,`${controls[index].id} must leave a gap`);
      }
    }
  });
}
