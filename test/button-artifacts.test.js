import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import {createRequire} from 'node:module';
const {saveObservation}=createRequire(import.meta.url)('../vendor/button-browser/artifacts.cjs');
test('button artifacts work in long Windows evidence paths without native toFile',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-long-buttons-')),directory=path.join(root,...Array.from({length:12},(_,i)=>'long-evidence-directory-'+i));
 const png=await sharp({create:{width:320,height:180,channels:3,background:'white'}}).png().toBuffer();
 await saveObservation({directory,png,observation:{observationId:'fixture',viewport:{width:320,height:180}},candidates:[]});
 assert.ok((await fs.stat(path.join(directory,'annotated.png'))).size>0);assert.ok((await fs.stat(path.join(directory,'buttons.png'))).size>0);
});
