import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../src/store.js";
import { animate, newProject, setLayers } from "../src/model.js";
import { Renderer, analyze, pixels } from "../src/render.js";

test("linked sprites, poses, variable durations, overlay edits and persistent undo", t=>{
  const dir = mkdtempSync(join(tmpdir(),"pixel-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const store = new Store(dir);
  const a = newProject({id:"sprite",width:4,height:3,palette:{r:"dd2233"}});
  setLayers(a,[{name:"arm",ops:["dot r 0 1"]}]);
  animate(a,"wave",{durations:[50,150],tracks:{arm:[[0,0],[1,0]]}});
  store.create(a);
  assert.throws(()=>store.create(a), /exists/);
  assert.throws(()=>store.change("sprite",p=>p.layers[0].ops.push("dot Z 0 0")), /Unknown color/);
  assert.throws(()=>store.load("../sprite"));
  assert.equal(store.load("sprite").layers[0].ops.length,1);
  const scene = newProject({id:"scene",width:8,height:4,palette:{}});
  animate(scene,"loop",{durations:[100,100,100],actors:[
    {project:"sprite",animation:"wave",x:0,y:0,path:[[2,2,0]]}
  ]});
  store.create(scene);
  const frames = new Renderer(store.load).all(scene,"loop");
  assert.deepEqual(frames.map(f=>f.data.findIndex(Boolean)),[8,10,10]);
  assert.deepEqual(analyze(frames).duplicates,[2]);
  assert.deepEqual(pixels(frames[0],[0,1,2,1]).rows,["A."]);
  store.change("sprite",p=>animate(p,"wave",{cels:{"0":["dot - 0 1"]}}));
  assert.deepEqual(analyze(new Renderer(store.load).all(scene,"loop")).empty,[0,2]);
  assert.deepEqual(new Store(dir).undo("sprite"),a);
  assert.throws(()=>store.undo("sprite"), /earlier/);
  assert.throws(()=>store.change("scene",p=>animate(p,"nested",{durations:[100],actors:[
    {project:"scene",animation:"loop",x:0,y:0}
  ]})),/separate/);
});
