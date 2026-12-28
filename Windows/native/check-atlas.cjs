// Run from Windows/native after a full bake. Uses the existing canvas dependency.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {loadImage} = require('@napi-rs/canvas');

async function checkAtlas() {
    const header = fs.readFileSync('../../dist/native/clips.h','utf8');
    const bytes = fs.readFileSync('../../dist/native/frames.bin');
    const keys = Array.from(header.matchAll(/\{"(\w+)",L"/g), m=>m[1]);
    assert.deepEqual(keys, ['black','orange','calico','golden','panda','maodie']);
    assert.equal(new Set(keys).size, keys.length);

    const stride = Number(header.match(/coatOffset = (\d+);/)[1]);
    const clips = new Map();
    let total = 0;
    for(const [,name,start,dirs,count] of header.matchAll(/Clip (\w+)\{(\d+),(\d+),(\d+)\}/g)){
        assert.equal(+start,total,name);
        assert(!clips.has(name),name);
        clips.set(name,[+start,+dirs,+count]);
        total += dirs*count;
    }
    for(const [name,[start,dirs,count]] of clips){
        if(!name.startsWith('black_'))continue;
        keys.forEach((key,i)=>{
            const id = key+name.slice('black'.length);
            assert.deepEqual(clips.get(id),[start+i*stride,dirs,count],id);
        });
    }
    assert.equal(clips.get('ball')[0],stride*keys.length);
    assert.equal(clips.get('ballFlip')[0],clips.get('ball')[0]+clips.get('ball')[2]);
    let offset = total*24;
    for(let id=0;id<total;id++){
        const [,,w,h,start,length] = Array.from({length:6},(_,j)=>bytes.readInt32LE(id*24+j*4));
        assert.equal(start,offset,'Frame '+id);
        assert(length>0 && start+length<=bytes.length);
        const image = await loadImage(bytes.subarray(start,start+length));
        assert.equal(image.width,w,'Width of frame '+id);
        assert.equal(image.height,h,'Height of frame '+id);
        offset += length;
    }
    assert.equal(offset,bytes.length);
    console.log(keys.length,'coats,',stride,'frames per coat,',total,'frames decoded');
}
checkAtlas().catch(error=>{console.error(error);process.exitCode=1;});
