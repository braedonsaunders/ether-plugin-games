import assert from "node:assert/strict";
import {test} from "node:test";
import {attachControllers,inputValues} from "../assets/controller.mjs";

const descriptor = {
  system:"n64",
  controller:{players:4,buttons:["A","B","C Up"],analog:true},
};

test("N64 controller hints map to the pinned RetroPad indices", () => {
  assert.deepEqual(inputValues(descriptor,{type:"button",button:"C Up",down:true}),[[23,32767]]);
  assert.deepEqual(inputValues(descriptor,{type:"axis",axis:"ly",value:-0.5}),[[18,0],[19,16384]]);
  assert.deepEqual(inputValues(descriptor,{type:"button",button:"Menu",down:true}),[]);
});

test("A LAN player can only drive its assigned port and releases it on leave", async () => {
  const calls = [];
  const events = [];
  const controllers=attachControllers({
    getDescriptor:()=>descriptor,
    getGameManager:()=>({simulateInput:(...args)=>calls.push(args)}),
    emit:(...args)=>events.push(args),
  });
  await controllers.command("controllerInput",{type:"joined",slot:3});
  await controllers.command("controllerInput",{type:"button",slot:3,button:"A",down:true,seq:1});
  await controllers.command("controllerInput",{type:"button",slot:3,button:"A",down:false,seq:1});
  await controllers.command("controllerInput",{type:"left",slot:3});
  assert.deepEqual(calls,[[2,0,1],[2,0,0]]);
  assert.deepEqual(events,[["controllerJoined",{slot:3}],["controllerLeft",{slot:3}]]);
});
