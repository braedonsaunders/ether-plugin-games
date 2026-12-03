import assert from 'node:assert/strict';
import { test } from 'node:test';
import { positionControls, reservedRects, touchControlLayout } from '../assets/touch-layout.mjs';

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
  const emulator = {virtualGamepad:{children:[{children:[node]}]}};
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
});
