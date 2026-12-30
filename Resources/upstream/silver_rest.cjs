// Silver shaded cat: from sitting through the three sleeping poses.
const { CatClips, CatPose, CatRig } = globalThis;

const seated = CatClips.clips.sit.pose(0);
Object.assign(seated.head, { y:58, yaw:.12, pitch:.02, roll:.025 });
Object.assign(seated.tail, { lift:-.28, side:.6, curlUp:0, curlSide:.78 });

const prone = CatPose.make(seated);
Object.assign(prone.pelvis, { y:12.5, z:-15 });
Object.assign(prone.chest, { y:12.8, z:13.5 });
Object.assign(prone.head, { y:31.5, z:23, yaw:.12, pitch:.08, roll:.025 });
Object.assign(prone.legFL, { x:8.8, z:46 });
Object.assign(prone.legFR, { x:-8.3, z:46.5 });
Object.assign(prone.legBL, { x:13, z:-13, curl:.78 });
Object.assign(prone.legBR, { x:-12, z:-15, curl:.82 });
prone.eyes.open=.93;

const chinDown = CatPose.make(prone);
Object.assign(chinDown.head, { x:.5, y:18.64, z:30, pitch:-.34, roll:.035 });

function ease(t, start=0, end=1) {
    const u=Math.max(0,Math.min(1,(t-start)/(end-start)));
    return u*u*(3-2*u);
}

function settle(t) {
    const lower=ease(t,.06,1);
    const pose=CatPose.lerp(seated,prone,lower);
    // Move each paw once, then keep its target planted while the chest settles.
    for (const [name,start,end,height] of [
        ['legFL',.04,.46,2.7],
        ['legFR',.22,.62,2.4],
        ['legBL',.17,.69,1.6],
        ['legBR',.29,.81,1.4],
    ]) {
        const u=ease(t,start,end);
        for (const axis of ['x','z','curl']) {
            pose[name][axis]=seated[name][axis]+u*(prone[name][axis]-seated[name][axis]);
        }
        pose[name].y=height*4*u*(1-u);
    }
    const shift=Math.sin(Math.PI*ease(t,0,.66));
    pose.chest.x-=1.65*shift;
    pose.head.x-=1.1*shift;
    return pose;
}

function lowerChin(t) {
    const pose=CatPose.lerp(prone,chinDown,ease(t,.10,1));
    // Reach forward first, then tilt the head up as the chin lowers.
    pose.head.z=prone.head.z+(chinDown.head.z-prone.head.z)*ease(t,0,.84);
    return pose;
}

const followStride=.55;
const followPhase=.25;
const followMoveAt=.52;
const walk=CatClips.clips.walk;
const seatedLean=CatPose.make(seated);
Object.assign(seatedLean.pelvis,{y:15,z:-5});
Object.assign(seatedLean.chest,{y:30,z:10});
Object.assign(seatedLean.head,{y:51,z:23,yaw:.06,pitch:.13});

function followWalk(phase,yaw) {
    return CatPose.lerp(standing,walk.pose(phase,yaw),followStride);
}

function riseToFollow(initial,t,yaw) {
    const step=followWalk(followPhase,yaw);
    const fromSit=initial===seated;
    const pose=t<followMoveAt
        ? CatPose.lerp(initial,standing,ease(t,0,followMoveAt))
        : CatPose.lerp(standing,step,ease(t,followMoveAt,1));
    if(t<followMoveAt){
        if(fromSit){
            const leanAt=.24;
            const [from,to,u]=t<leanAt
                ? [seated,seatedLean,ease(t,0,leanAt)]
                : [seatedLean,standing,ease(t,leanAt,followMoveAt)];
            for(const part of ['pelvis','chest','head']){
                pose[part]=CatPose.lerp({[part]:from[part]},{[part]:to[part]},u)[part];
            }
        }else{
            const liftHead=ease(t,0,initial===chinDown?.40:followMoveAt);
            pose.head=CatPose.lerp({head:initial.head},{head:standing.head},liftHead).head;
        }
        const tailRise=ease(t,.16,followMoveAt);
        pose.tail=CatPose.lerp({tail:initial.tail},{tail:standing.tail},tailRise).tail;
    }
    const steps=fromSit?[
        ['legBL',.25,.54], ['legBR',.34,.68], ['legFL',.51,.83], ['legFR',.62,.99],
    ]:[
        ['legBL',.08,.46], ['legBR',.14,.52], ['legFL',.30,.76], ['legFR',.43,.96],
    ];
    for(const [part,start,end] of steps) {
        const u=ease(t,start,end);
        pose[part]=CatPose.lerp({[part]:initial[part]},{[part]:step[part]},u)[part];
        pose[part].y+=Math.sin(Math.PI*u)**2*(part==='legFL'||part==='legFR'?4:2.6);
    }
    return pose;
}

function followRiseClip(initial,duration) {
    return {
        duration,
        pose:(t,yaw=0)=>riseToFollow(initial,t,yaw),
        adjustTail:t=>t===1?undefined:(tail,radius)=>restTail(tail,radius,undefined,1-ease(t,.34,.88)),
    };
}

function doze(t) {
    const pose=CatPose.make(chinDown);
    pose.eyes.open *= 1-ease(t,.06,.72);
    pose.fx.zzz=ease(t,.72,1);
    pose.fx.phase=t/3;
    return pose;
}

const sleeping=doze(1);
const curled=CatPose.make(sleeping);
Object.assign(curled.pelvis, { x:7.5, y:12, z:-13, roll:-.20 });
Object.assign(curled.chest, { x:-5, y:11.5, z:4, roll:-.26 });
Object.assign(curled.head, { x:4, y:17.8, z:13.5, yaw:1.08, pitch:.18, roll:.22 });
Object.assign(curled.legFL, { x:10.5, z:9, curl:1 });
Object.assign(curled.legFR, { x:-5, z:10.5, curl:1 });
Object.assign(curled.legBL, { x:13.5, z:-1.5, curl:.94 });
Object.assign(curled.legBR, { x:1, z:-8, curl:.95 });
Object.assign(curled.tail, { lift:-.28, side:1.38, curlSide:2.56 });

const bellyUp=CatPose.make(curled);
Object.assign(bellyUp.root, { roll:2.76, pivotY:12, yaw:-.18 });
Object.assign(bellyUp.pelvis, { x:0, y:12, z:-24, roll:-.10 });
Object.assign(bellyUp.chest, { x:0, y:13, z:11, roll:.10 });
Object.assign(bellyUp.head, { x:-3, y:7, z:33, yaw:-.54, pitch:.19, roll:-1.43 });
// Let the far forepaw clear the cheek while the near one curls over the chest.
Object.assign(bellyUp.legFL, { x:12, y:-20, z:0, curl:.85 });
Object.assign(bellyUp.legFR, { x:-12, y:-20, z:-4, curl:.90 });
Object.assign(bellyUp.legBL, { x:19, y:-14, z:-28, curl:.60 });
Object.assign(bellyUp.legBR, { x:-15, y:-20, z:-21, curl:.68 });
Object.assign(bellyUp.tail, { lift:-.28, side:.55, curlSide:.75 });

const sleepLoopSeconds=1;
const curlSeconds=2.6;
const rollSeconds=3.15;
const returnSeconds=3.25;
const backSleepPhase=curlSeconds+rollSeconds;
const wakeSeconds=1.5;
const slowWakeSeconds=2*wakeSeconds;
const plantedAt=.42;
const stretchedAt=.72;
const releaseAt=.75;
const slowFrontAt=.52;
const rearAt=.79;
const rearReleaseAt=.84;
const stretchHoldSeconds=.6;
const rearStretchReachScale=1.5;
const rearStretchRecoveryScale=1.5;

// Time the motion leading into each hold separately from the hold itself.
function stretchTiming(seconds, plateaus, recoveryScale=1) {
    let elapsed=0, previousRelease=0;
    const holds=plateaus.map(([peak,release,motionScale=1])=>{
        const motionSeconds=seconds*motionScale;
        const start=elapsed+(peak-previousRelease)*motionSeconds;
        const end=start+stretchHoldSeconds;
        elapsed=end;
        previousRelease=release;
        return {peak,release,start,end,motionSeconds};
    });
    const recoverySeconds=seconds*recoveryScale;
    const duration=elapsed+(1-previousRelease)*recoverySeconds;
    return {duration,progress(t){
        if(t>=1)return 1;
        const elapsed=t*duration;
        let origin=0, progress=0;
        for(const {peak,release,start,end,motionSeconds} of holds){
            if(elapsed<start)return progress+(elapsed-origin)/motionSeconds;
            if(elapsed<end)return peak;
            origin=end;
            progress=release;
        }
        return progress+(elapsed-origin)/recoverySeconds;
    }};
}

const fastTiming=stretchTiming(wakeSeconds,[[stretchedAt,releaseAt]]);
const slowTiming=stretchTiming(slowWakeSeconds,[
    [slowFrontAt,slowFrontAt], [rearAt,rearReleaseAt,rearStretchReachScale],
],rearStretchRecoveryScale);

function skipPlateau(t,peak,release) {
    return t-Math.max(0,Math.min(t-peak,release-peak));
}

const standing=CatClips.clips.idle.pose(0);
const planted=CatPose.make(prone);
Object.assign(planted.pelvis, { x:2, y:16, z:-19, roll:-.08 });
Object.assign(planted.chest, { y:18, z:12, roll:-.10 });
Object.assign(planted.head, { x:0, y:33, z:25, yaw:.12, pitch:.02, roll:.04 });
Object.assign(planted.legFL, { z:46 });
Object.assign(planted.legFR, { z:44 });
Object.assign(planted.legBL, { x:11, z:-23, curl:0 });
Object.assign(planted.legBR, { x:-11, z:-22, curl:0 });
Object.assign(planted.tail, { side:.4, curlSide:.48 });

const frontStretch=CatPose.make(planted);
Object.assign(frontStretch.pelvis, { x:0, y:37, z:-20, roll:0 });
Object.assign(frontStretch.chest, { y:8, z:16, roll:0 });
Object.assign(frontStretch.head, { y:17, z:31, pitch:-.18, roll:0 });
frontStretch.eyes.open=.76;

const proneForepaws={legFL:sleeping.legFL,legFR:sleeping.legFR};
const pronePlanted=CatPose.merge(CatPose.make(planted),{
    ...proneForepaws, head:{y:27},
});
const proneStretch=CatPose.merge(CatPose.make(frontStretch),proneForepaws);

function wakeFromSleep(t, initial, sleepPhase, seconds=wakeSeconds) {
    const pawsAlreadyPlanted=initial===sleeping;
    const support=pawsAlreadyPlanted?pronePlanted:planted;
    const stretch=pawsAlreadyPlanted?proneStretch:frontStretch;
    if(t>=plantedAt){
        const pose=t<releaseAt
            ? CatPose.lerp(support,stretch,ease(t,plantedAt,stretchedAt))
            : CatPose.lerp(stretch,standing,ease(t,releaseAt,1));
        const tailTime=skipPlateau(t,stretchedAt,releaseAt);
        pose.tail=CatPose.lerp({tail:planted.tail},{tail:standing.tail},
            ease(tailTime,.59,skipPlateau(1,stretchedAt,releaseAt))).tail;
        return pose;
    }

    const pose=CatPose.lerp(initial,support,ease(t,0,plantedAt));
    if(!pawsAlreadyPlanted){
        const tuck=Math.sin(Math.PI*ease(t,0,plantedAt))**2;
        const fromBack=Math.abs(initial.root.roll)>2;
        for (const [part,start] of [['legFL',.09],['legFR',.12]]) {
            const reach=ease(t,start,plantedAt);
            pose[part]=CatPose.lerp({[part]:initial[part]},{[part]:support[part]},reach)[part];
            if(fromBack){
                pose[part].z-=4*tuck;
            }else{
                // Clear the tucked wrists before planting each paw for the stretch.
                pose[part].y+=2.8*4*reach*(1-reach);
            }
        }
        if(!fromBack){
            pose.head=CatPose.lerp({head:initial.head},{head:support.head},ease(t,.02,.35)).head;
        }
    }
    pose.eyes.open=support.eyes.open*ease(t,.07,.34);
    pose.fx.zzz=1-ease(t,0,.19);
    pose.fx.phase=(1+((sleepPhase+t*seconds)/sleepLoopSeconds)%1)/3;
    return pose;
}

function slowWake(t,initial,sleepPhase) {
    if(t<=slowFrontAt){
        const frontProgress=t/slowFrontAt*stretchedAt;
        const frontSeconds=slowWakeSeconds*slowFrontAt/stretchedAt;
        return wakeFromSleep(frontProgress,initial,sleepPhase,frontSeconds);
    }

    const front=wakeFromSleep(stretchedAt,initial,sleepPhase);
    const rear=CatPose.make(front);
    Object.assign(rear.pelvis,{y:19,z:-17});
    Object.assign(rear.chest,{y:29,z:28});
    Object.assign(rear.head,{y:45,z:37,pitch:-.04});
    // Rock onto the planted forepaws while both hind paws slide back together.
    rear.legBL.z-=18;
    rear.legBR.z-=18;

    const pose=t<rearReleaseAt
        ? CatPose.lerp(front,rear,ease(t,slowFrontAt,rearAt))
        : CatPose.lerp(rear,standing,ease(t,rearReleaseAt,1));
    if(t>=rearReleaseAt){
        for(const [leg,start,end] of [
            ['legBL',.84,.96],['legBR',.84,.96],['legFL',.89,1],['legFR',.9,1],
        ]){
            const step=ease(t,start,end);
            pose[leg]=CatPose.lerp({[leg]:rear[leg]},{[leg]:standing[leg]},step)[leg];
            pose[leg].y+=2.8*4*step*(1-step);
        }
    }
    const tailTime=skipPlateau(t,rearAt,rearReleaseAt);
    pose.tail=CatPose.lerp({tail:front.tail},{tail:standing.tail},
        ease(tailTime,slowFrontAt,skipPlateau(1,rearAt,rearReleaseAt))).tail;
    return pose;
}

function sleepLoop(base, t, leadSeconds=0) {
    const pose=CatPose.make(base);
    // The three evenly spaced Zs return to the same positions after a third of a cycle.
    pose.fx.phase=(1+(leadSeconds/sleepLoopSeconds+t%1)%1)/3;
    return pose;
}

function curlUp(t) {
    const pose=CatPose.lerp(sleeping,curled,ease(t,.11,.94));
    // Tuck the front paws before bringing the head in against the body.
    for (const [part,start,end] of [
        ['legFL',0,.57], ['legFR',.09,.68], ['head',.21,1], ['tail',.28,1],
    ]) {
        pose[part]=CatPose.lerp({[part]:sleeping[part]},{[part]:curled[part]},ease(t,start,end))[part];
    }
    pose.fx.phase=(1+(t*curlSeconds/sleepLoopSeconds)%1)/3;
    return pose;
}

function rollOnBack(t) {
    const pose=CatPose.lerp(curled,bellyUp,ease(t,.14,.91));
    // Loosen the paws before the body rolls through its side.
    for (const [part,start,end] of [
        ['legFL',0,.80], ['legFR',.07,.88], ['head',.16,1],
    ]) {
        pose[part]=CatPose.lerp({[part]:curled[part]},{[part]:bellyUp[part]},ease(t,start,end))[part];
    }
    pose.fx.phase=(1+((curlSeconds+t*rollSeconds)/sleepLoopSeconds)%1)/3;
    return pose;
}

function rollToProne(t) {
    const pose=CatPose.lerp(bellyUp,sleeping,ease(t,.10,.82));
    // Unroll the shoulders first. Let the front paws reach out as they near the floor.
    for (const [part,start,end] of [
        ['legFL',.28,.82], ['legFR',.37,.91], ['head',.19,1],
    ]) {
        pose[part]=CatPose.lerp({[part]:bellyUp[part]},{[part]:sleeping[part]},ease(t,start,end))[part];
    }
    const tuck=Math.sin(Math.PI*ease(t,0,.48))**2;
    pose.legFL.y+=4*tuck;
    pose.legFR.y+=4*tuck;
    // The chin stays clear of the paws while they slide out, then eases onto the floor.
    pose.head.y+=7*Math.sin(Math.PI*ease(t,.37,1))**2;
    pose.fx.phase=(1+((backSleepPhase+t*returnSeconds)/sleepLoopSeconds)%1)/3;
    return pose;
}

function restTail(tail, radius, segments, weight=1) {
    const rootHeight=tail[0].y;
    let original=tail[0];
    for (let i=1;i<tail.length;i++) {
        const point=tail[i], previous=tail[i-1];
        const dx=point.x-original.x, dz=point.z-original.z;
        const horizontal=Math.hypot(dx,dz);
        const length=segments?.[i-1].length ?? Math.hypot(horizontal,point.y-original.y);
        original={...point};
        const floor=radius(i)+.2;
        const height=floor+Math.max(0,rootHeight-floor)*(1-ease(i,0,6));
        const target=point.y+(height-point.y)*weight;
        const rise=Math.max(-length,Math.min(length,target-previous.y));
        const reach=Math.sqrt(Math.max(0,length*length-rise*rise));
        const heading=segments?.[i-1].heading ?? Math.atan2(dx,dz);
        point.x=previous.x+reach*Math.sin(heading);
        point.y=previous.y+rise;
        point.z=previous.z+reach*Math.cos(heading);
    }
}

function tailSegments(base, yaw) {
    const pose=CatPose.make(base);
    pose.root.yaw+=yaw;
    const {tail}=CatRig.solve(pose);
    let heading=Math.atan2(tail[1].x-tail[0].x,tail[1].z-tail[0].z);
    return tail.slice(1).map((point,i)=>{
        const prev=tail[i];
        const dx=point.x-prev.x, dz=point.z-prev.z;
        heading+=CatPose.wrap(Math.atan2(dx,dz)-heading);
        return {heading,length:Math.hypot(dx,dz,point.y-prev.y)};
    });
}

function blendRestTail(from,to,u,yaw,model='silver') {
    const coat=CatRig.coat;
    CatRig.coat=model;
    let start,end;
    try {
        start=tailSegments(from,yaw);
        end=tailSegments(to,yaw);
    } finally {
        CatRig.coat=coat;
    }

    // Follow the turn on the floor independently of the rotating hips.
    const tipDelta=end.at(-1).heading-start.at(-1).heading;
    const offset=CatPose.wrap(tipDelta)-tipDelta;
    const segments=start.map((part,i)=>({
        heading:part.heading+u*(end[i].heading+offset-part.heading),
        length:part.length+u*(end[i].length-part.length),
    }));
    return (tail,radius)=>restTail(tail,radius,segments);
}

function wakeTail(initial,t,yaw,coat) {
    if(t>0 && t<plantedAt)return blendRestTail(initial,planted,ease(t,0,plantedAt),yaw,coat);
    if(t===1)return undefined;
    const weight=1-ease(t,releaseAt,1);
    return (tail,radius)=>restTail(tail,radius,undefined,weight);
}

function slowWakeTail(initial,t,yaw,coat) {
    if(t<=slowFrontAt)return wakeTail(initial,t/slowFrontAt*stretchedAt,yaw,coat);
    if(t===1)return undefined;
    const weight=1-ease(skipPlateau(t,rearAt,rearReleaseAt),
        slowFrontAt,skipPlateau(.93,rearAt,rearReleaseAt));
    return (tail,radius)=>restTail(tail,radius,undefined,weight);
}

function wakeClip(initial,sleepPhase,slow=false,coat='silver') {
    const timing=slow?slowTiming:fastTiming;
    return {
        duration:timing.duration,
        pose:t=>slow
            ? slowWake(timing.progress(t),initial,sleepPhase)
            : wakeFromSleep(timing.progress(t),initial,sleepPhase),
        adjustTail:(t,yaw)=>(slow?slowWakeTail:wakeTail)(initial,timing.progress(t),yaw,coat),
    };
}

module.exports = {
    restTail,
    wakeClip,
    blendRestTail,
    wakeTiming:{
        frontSeconds:wakeSeconds*stretchedAt,
        slowFrontSeconds:slowWakeSeconds*slowFrontAt,
        holdSeconds:stretchHoldSeconds,
        rearHoldStart:(rearAt-slowFrontAt)*slowWakeSeconds*rearStretchReachScale,
    },
    sitDown: { duration:.45, pose:t=>CatPose.lerp(standing,seated,ease(t)) },
    sit: { pose:()=>CatPose.make(seated) },
    followFromSit: followRiseClip(seated,.68),
    lieDown: { duration:2.15, pose:settle },
    prone: { pose:()=>CatPose.make(prone) },
    lowerChin: { duration:1.35, pose:lowerChin },
    chinDown: { pose:()=>CatPose.make(chinDown) },
    followFromProne: followRiseClip(prone,.64),
    followFromChinDown: followRiseClip(chinDown,.78),
    followWalk: { duration:walk.duration, loop:true, pose:(t,yaw=0)=>followWalk((followPhase+t)%1,yaw) },
    doze: { duration:1.1, pose:doze },
    sleep: { duration:sleepLoopSeconds, loop:true, pose:t=>sleepLoop(sleeping,t) },
    curlUp: { duration:curlSeconds, pose:curlUp },
    curledSleep: { duration:sleepLoopSeconds, loop:true, pose:t=>sleepLoop(curled,t,curlSeconds) },
    rollOnBack: { duration:rollSeconds, pose:rollOnBack, adjustTail:(t,yaw)=>
        t===0 || t===1 ? restTail : blendRestTail(curled,bellyUp,ease(t,.24,1),yaw) },
    sleepOnBack: { duration:sleepLoopSeconds, loop:true, pose:t=>sleepLoop(bellyUp,t,backSleepPhase) },
    rollToProne: { duration:returnSeconds, pose:rollToProne, adjustTail:(t,yaw)=>
        t===0 || t===1 ? restTail : blendRestTail(bellyUp,sleeping,ease(t,.15,.94),yaw) },
    wakeFromBack: wakeClip(bellyUp,backSleepPhase),
    wakeFromCurl: wakeClip(curled,curlSeconds),
    wakeFromProne: wakeClip(sleeping,0),
    slowWakeFromBack: wakeClip(bellyUp,backSleepPhase,true),
    slowWakeFromCurl: wakeClip(curled,curlSeconds,true),
    slowWakeFromProne: wakeClip(sleeping,0,true),
};
