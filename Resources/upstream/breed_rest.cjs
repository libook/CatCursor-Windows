const {CatClips,CatPose,CatRig}=globalThis;
const silver=require('./silver_rest.cjs');
const stand=CatClips.clips.idle.pose(0);
const boardY=113;
const boardOrigin={x:51,z:9};
const landingYaw=.88;
const boardExitDistance=57;
const restYaw=-Math.PI/4;
const frontPaws=['legFL','legFR'];
const smooth=t=>{
    const u=Math.max(0,Math.min(1,t));
    return u*u*(3-2*u);
};
const pose=(base,parts)=>CatPose.merge(CatPose.make(base),parts);
const still=base=>({pose:()=>CatPose.make(base)});
const motion=(duration,poseAt,extra={})=>({duration,pose:poseAt,...extra});
const blend=(a,b,t)=>CatPose.lerp(a,b,smooth(t));
const loop=(base,phase)=>motion(1,t=>pose(base,{fx:{phase:(1+(phase+t%1)%1)/3}}),{loop:true});
const sleeping=base=>pose(base,{eyes:{open:0},fx:{zzz:1}});
const restTail=silver.restTail;

function settleToSleep(base,asleep){
    return motion(1.1,t=>{
        const p=blend(base,asleep,t/.74);
        p.fx.zzz=smooth((t-.74)/.26);
        p.fx.phase=t/3;
        return p;
    });
}

function sleepCycle(coat,bases,durations,board=()=>0){
    const phases=bases.map((_,i)=>1+durations.slice(0,i).reduce((a,b)=>a+b,0));
    return bases.map((base,i)=>{
        const next=bases[(i+1)%bases.length],duration=durations[i];
        const phase=i===bases.length-1?1-duration%1:phases[i];
        const turn=motion(duration,t=>{
            const p=blend(base,next,t);
            // Let the paws clear each other during the weight shift.
            const shift=Math.sin(Math.PI*t)**2;
            p.legFL.x+=2*shift;p.legFR.x-=2*shift;
            p.fx.phase=(1+(phase+t*duration)%1)/3;
            return p;
        },{
            adjustTail:(t,yaw)=>t===0||t===1?restTail:
                silver.blendRestTail(base,next,smooth(t),yaw,coat),
            board,
        });
        return {
            sleep:{...loop(base,phases[i]),board}, turn, phase:(phases[i]-1)%1,
            base,
        };
    });
}

function getUp(from,seconds,tail=restTail){
    const phase=.25;
    return motion(seconds,(t,yaw)=>{
        const first=CatPose.lerp(stand,CatClips.clips.walk.pose(phase,yaw),.55);
        const p=blend(from,first,t);
        for(const [i,leg] of ['legBL','legBR',...frontPaws].entries()){
            const u=smooth((t-.09*i)/(1-.09*i));
            p[leg]=blend({paw:from[leg]},{paw:first[leg]},u).paw;
            p[leg].y+=3*Math.sin(Math.PI*u)**2;
        }
        return p;
    },{adjustTail:t=>t===1?undefined:(points,r)=>tail(points,r,undefined,1-smooth(t))});
}

function sitting(){
    return pose(CatClips.clips.sit.pose(0),{
        head:{yaw:.08,pitch:0,roll:0},tail:{lift:-.22,side:.85,curlUp:0,curlSide:.82},
    });
}

const devonSit=sitting();
const devonProne=pose(devonSit,{
    pelvis:{x:2,y:12,z:-19,roll:-.10},chest:{x:-3,y:10.5,z:13,roll:.14},
    head:{x:-3,y:31,z:24,yaw:.24,pitch:.02,roll:-.04},
    legFL:{x:8,y:-1,z:23,curl:.56},legFR:{x:-19,y:-25,z:24,curl:.33},
    legBL:{x:12,y:0,z:-19,curl:.74},legBR:{x:-10,y:0,z:-17,curl:.82},
    tail:{lift:-.93,side:-.05,curlUp:.16,curlSide:.24,ground:0},
});
const devonCurl=sleeping(pose(devonProne,{
    pelvis:{x:7,y:12,z:-13,roll:-.2},chest:{x:-5,y:11,z:4,roll:-.25},
    head:{x:4,y:16,z:15,yaw:.9,pitch:.23,roll:.25},
    legFL:{x:10,y:0,z:10,curl:1},legFR:{x:-5,y:0,z:12,curl:1},
    legBL:{x:13,z:1,curl:.9},legBR:{x:0,z:-7,curl:.9},
    tail:{lift:-.22,side:1.38,curlSide:2.35,ground:1},
}));

function backPose(base,variant){
    return sleeping(pose(base,{
        root:{roll:variant?2.95:2.68,pivotY:12,yaw:-.2},
        pelvis:{x:0,y:12,z:-22,roll:-.09},chest:{x:0,y:13,z:11,roll:.12},
        head:{x:-3,y:7,z:variant?35:30,yaw:variant?-.68:-.51,pitch:.15,roll:-1.27},
        legFL:{x:variant?17:11,y:variant?-7:-20,z:variant?35:4,curl:variant?.15:.9},
        legFR:{x:-13,y:variant?-11:-21,z:variant?26:-8,curl:variant?.32:.85},
        legBL:{x:variant?22:17,y:variant?-9:-16,z:variant?-43:-27,curl:variant?.18:.58},
        legBR:{x:-16,y:variant?-8:-19,z:variant?-36:-23,curl:variant?.22:.69},
        tail:{lift:-.25,side:.57,curlSide:.7,ground:1},
    }));
}

const devonBack=backPose(devonCurl,false);
const onBoard=()=>1;
const devonCycle=sleepCycle('devon',[devonCurl,devonBack],[3,3],onBoard);

const turnYaw=Math.atan2(boardOrigin.x,boardOrigin.z)-restYaw;
const landingTurn=landingYaw-restYaw;
const turned=pose(stand,{
    root:{yaw:turnYaw},head:{pitch:-.52,y:52},
    tail:{lift:.15,side:.42,curlUp:.08,curlSide:.58},
});
const crouched=pose(turned,{
    pelvis:{y:13,z:-16},chest:{y:19,z:11},head:{y:41,z:23,pitch:-.62},
    legBL:{x:10,y:0,z:-13,curl:.58},legBR:{x:-10,y:0,z:-14,curl:.58},
});
const pushingOff=pose(crouched,{
    pelvis:{y:30,z:-19},chest:{y:50,z:6},head:{y:67,z:17,pitch:-.61},
    legFL:{x:9,y:43,z:31,curl:.03},legFR:{x:-10,y:38,z:30,curl:.12},
    legBL:{x:10,y:0,z:-16,curl:.03},legBR:{x:-10,y:0,z:-16,curl:.03},
    tail:{lift:-.36,side:.22,curlUp:.06,curlSide:.38,ground:0},
});
const gripping=pose(pushingOff,{
    pelvis:{y:1,z:-20},chest:{y:18,z:4},head:{y:39,z:20,pitch:-.24},
    legFL:{x:9,y:23,z:25,curl:.12},legFR:{x:-10,y:22,z:25,curl:.19},
    legBL:{x:9,y:-15,z:-32,curl:.48},legBR:{x:-10,y:-19,z:-29,curl:.46},
});
const atop=pose(stand,{
    root:{yaw:landingTurn},pelvis:{y:24,z:-19},chest:{y:21,z:9},head:{y:42,z:24,pitch:.06},
    legFL:{x:8,y:0,z:23,curl:.15},legFR:{x:-10,y:0,z:21,curl:.15},
    legBL:{x:10,y:0,z:-21,curl:.22},legBR:{x:-10,y:0,z:-20,curl:.22},
    tail:{...devonProne.tail},
});

const boardApproach=.36;
const landedAt=.76, turnedAt=.90;
const stages=[
    [0,devonSit,0,0], [.24,turned,0,0],
    [.39,crouched,0,0], [.47,pushingOff,0,0],
    [.59,gripping,.76,boardY-26],
    [.72,atop,1,boardY+1.5], [landedAt,atop,1,boardY],
];
const climbSeconds=1.85, turnSeconds=.58, settleSeconds=.35;
const ascentSeconds=climbSeconds+turnSeconds+settleSeconds;

function ascentProgress(t){
    const seconds=t*ascentSeconds;
    if(seconds<climbSeconds)return seconds/climbSeconds*landedAt;
    const afterLanding=seconds-climbSeconds;
    if(afterLanding<turnSeconds)return landedAt+(turnedAt-landedAt)*afterLanding/turnSeconds;
    return Math.min(1,turnedAt+(1-turnedAt)*(afterLanding-turnSeconds)/settleSeconds);
}

// World-space targets along the lip. The shoulders move over the paws after contact.
const boardGrip=[
    ['legFL',69,10,.548], ['legFR',65,28,.57],
];
function holdBoardEdge(p,t,height){
    const yaw=p.root.yaw+restYaw;
    const sin=Math.sin(yaw),cos=Math.cos(yaw);
    for(const [leg,x,z,start] of boardGrip){
        const weight=smooth((t-start)/(.59-start))*(1-smooth((t-.68)/(landedAt-.68)));
        const dx=x-p.root.x, dz=z-p.root.z;
        // Undo the breed's foot-target proportions before applying the world-space grip.
        p[leg].x+=( (cos*dx-sin*dz)/.93-p[leg].x)*weight;
        p[leg].z+=( (sin*dx+cos*dz)/1.12-p[leg].z)*weight;
        p[leg].y+=((boardY+3.8-height-7*(1-smooth((t-.59)/.07)))/1.2-p[leg].y)*weight;
    }
}

function turnOnBoard(u){
    const yaw=restYaw+landingTurn*(1-smooth(u));
    const p=pose(atop,{root:{yaw:yaw-restYaw}});
    p.head.yaw-=.12*Math.sin(Math.PI*u);
    p.pelvis.roll+=.045*Math.sin(4*Math.PI*u);
    p.chest.roll-=.05*Math.sin(4*Math.PI*u);
    // Each paw holds its old world-space contact until its turn to step.
    for(const [leg,offset] of [['legFL',0],['legBR',.10],['legFR',.17],['legBL',.25]]){
        const first=smooth((u-offset)/.34);
        const second=smooth((u-offset-.40)/.35);
        const pawYaw=restYaw+landingTurn*(1-(first+second)/2);
        const delta=pawYaw-yaw, x=atop[leg].x*.93, z=atop[leg].z*1.12;
        p[leg].x=(x*Math.cos(delta)+z*Math.sin(delta))/.93;
        p[leg].z=(z*Math.cos(delta)-x*Math.sin(delta))/1.12;
        p[leg].y+=4.8*(Math.sin(Math.PI*first)**2+Math.sin(Math.PI*second)**2);
    }
    return p;
}

function ascentSample(t){
    if(t>=landedAt){
        const facingSeat=turnOnBoard(1);
        const p=t<turnedAt?turnOnBoard((t-landedAt)/(turnedAt-landedAt)):
            blend(facingSeat,devonProne,(t-turnedAt)/(1-turnedAt));
        p.root.x=boardOrigin.x;p.root.z=boardOrigin.z;
        return {pose:p,height:boardY};
    }
    const index=stages.findIndex(([end],i)=>i>0&&t<=end);
    const [start,from,x0,y0]=stages[index-1], [end,to,x1,y1]=stages[index];
    const u=(t-start)/(end-start);
    const p=blend(from,to,u);
    if(index===1){
        for(const [i,leg] of ['legFL','legBR','legFR','legBL'].entries()){
            const step=smooth((u-i*.15)/.55);
            p[leg]=blend({paw:from[leg]},{paw:to[leg]},step).paw;
            p[leg].y+=4*Math.sin(Math.PI*step)**2;
        }
    }
    const flight=index===5?1-(1-u)**1.5:index===4?u**1.2:smooth(u);
    const travel=x0+(x1-x0)*flight;
    p.root.x=boardOrigin.x*travel;
    p.root.z=boardOrigin.z*travel;
    const height=y0+(y1-y0)*flight;
    if(t>.548)holdBoardEdge(p,t,height);
    return {pose:p,height};
}

function perched(source){
    return {...source,height:boardY,pose:(t,yaw)=>{
        const p=source.pose(t,yaw);
        p.root.x+=boardOrigin.x;p.root.z+=boardOrigin.z;
        return p;
    }};
}

function landing(from,t,yaw){
    const first=CatPose.lerp(stand,CatClips.clips.walk.pose(.25,yaw),.55);
    const preparation=pose(stand,{head:{pitch:.23},pelvis:{y:23},chest:{y:21}});
    const flight=pose(first,{
        head:{pitch:.21,y:38},chest:{y:26,z:18},pelvis:{y:32,z:-21},
        legFL:{x:9,y:-7,z:38},legFR:{x:-10,y:-5,z:34},
        legBL:{x:11,y:3,z:-32},legBR:{x:-10,y:6,z:-30},
    });
    const p=t<.32?blend(from,preparation,t/.32):t<.64?
        blend(preparation,flight,(t-.32)/.32):blend(flight,first,(t-.64)/.36);
    const u=smooth((t-.32)/.68);
    p.root.x=boardOrigin.x+Math.sin(yaw)*boardExitDistance*u;
    p.root.z=boardOrigin.z+Math.cos(yaw)*boardExitDistance*u;
    return p;
}
const landingHeight=t=>boardY*(1-smooth((t-.32)/.55));

function headTurn(side){
    return motion(3.4,t=>{
        const amount=smooth(Math.min(t*4,(1-t)*4));
        return pose(devonProne,{head:{yaw:devonProne.head.yaw+side*.57*amount,
            roll:devonProne.head.roll+side*.08*amount}});
    },{board:onBoard});
}

const devon={
    sitDown:motion(.42,t=>blend(stand,devonSit,t)),
    sit:still(devonSit),
    lieDown:motion(ascentSeconds,t=>ascentSample(ascentProgress(t)).pose,{
        board:t=>smooth((ascentProgress(t)-.02)/.31),
        height:t=>ascentSample(ascentProgress(t)).height,
        shadow:t=>1-smooth((ascentProgress(t)-.43)/.2),
        adjustTail:t=>t===1?undefined:(tail,r)=>restTail(tail,r,undefined,1-smooth((ascentProgress(t)-.22)/.27)),
    }),
    prone:perched({...still(devonProne),board:onBoard,adjustTail:()=>undefined}),
    lookLeft:perched({...headTurn(-1),adjustTail:()=>undefined}),
    lookRight:perched({...headTurn(1),adjustTail:()=>undefined}),
    doze:perched({...settleToSleep(devonProne,devonCurl),board:onBoard,
        adjustTail:t=>(tail,r)=>restTail(tail,r,undefined,smooth(t/.74))}),
    followFromSit:getUp(devonSit,.60),
    followFromProne:motion(.83,(t,yaw)=>landing(devonProne,t,yaw),
        {board:t=>1-smooth((t-.56)/.42),height:landingHeight,
            adjustTail:()=>undefined}),
    jumpAfterWake:motion(.76,(t,yaw)=>landing(stand,t,yaw),
        {board:t=>1-smooth((t-.56)/.42),height:landingHeight,adjustTail:()=>undefined}),
    cycle:devonCycle,
    boardApproach:boardApproach/landedAt*climbSeconds/ascentSeconds,
    perched,
    boardExit:{
        x:boardOrigin.x+Math.sin(restYaw)*boardExitDistance,
        z:boardOrigin.z+Math.cos(restYaw)*boardExitDistance,
    },
};

const longSit=sitting();
const longProne=pose(longSit,{
    root:{roll:1.12,pivotY:9,yaw:-.12},
    pelvis:{x:2,y:11,z:-19,roll:-.16},chest:{x:0,y:12,z:10,roll:.08},
    head:{x:4,y:23,z:23,yaw:.14,pitch:.07,roll:-.42},
    legFL:{x:13,y:0,z:27,curl:.25},legFR:{x:-11,y:0,z:33,curl:.15},
    legBL:{x:16,y:-3,z:-19,curl:.43},legBR:{x:-12,y:0,z:-16,curl:.53},
    tail:{lift:-.3,side:1.05,curlSide:1.48,ground:1},
});
const sideSleep=sleeping(pose(longProne,{
    root:{roll:1.25},head:{y:16,z:25,pitch:.16,roll:-.25},
    legFL:{z:22,curl:.42},legBR:{z:-12,curl:.72},
}));
const longBack=backPose(sideSleep,false), longRelaxed=backPose(sideSleep,true);
const longCycle=sleepCycle('longhair',[sideSleep,longBack,longRelaxed],[3,3,3]);

function earFlick(side){
    return motion(.6,t=>{
        const p=CatPose.make(longProne);
        const flick=smooth(Math.min(t/.24,(1-t)/.62));
        p[side].pitch+=.31*flick;p[side].splay+=.27*flick;
        return p;
    });
}

const longhair={
    sitDown:motion(.48,t=>blend(stand,longSit,t)),
    sit:still(longSit),
    lieDown:motion(1.9,t=>blend(longSit,longProne,t)),
    prone:still(longProne),
    lookLeft:earFlick('earL'),lookRight:earFlick('earR'),
    doze:settleToSleep(longProne,sideSleep),
    followFromSit:getUp(longSit,.65), followFromProne:getUp(longProne,.78),
    cycle:longCycle,
};

function drawBoard(g,amount){
    if(amount<=0)return;
    const center=CatRig.project({x:boardOrigin.x,y:boardY,z:boardOrigin.z});
    g.save();
    g.translate(center.x,center.y);
    g.globalAlpha*=amount;
    g.lineJoin='round';
    g.beginPath();
    g.moveTo(-44,-11);g.lineTo(-21,9);g.lineTo(37,0);g.lineTo(21,-17);g.closePath();
    g.lineWidth=2;g.strokeStyle='#f6f6f3';g.stroke();
    g.fillStyle='#a68a76';g.fill();
    g.beginPath();g.moveTo(-44,-11);g.lineTo(-21,9);g.lineTo(37,0);
    g.lineTo(37,5);g.lineTo(-21,14);g.lineTo(-44,-6);g.closePath();
    g.fillStyle='#776052';g.fill();
    g.lineWidth=1.2;g.strokeStyle='#e5ded5';g.stroke();
    g.restore();
}

module.exports={devon,longhair,drawBoard};
