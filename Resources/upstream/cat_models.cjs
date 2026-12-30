// Model geometry and coat artwork for the additional Windows cats.
const { CatPose, CatRig } = globalThis;
const { createCanvas } = require('../../tools/node_modules/@napi-rs/canvas');
const tailMaterial = createCanvas(1, 1);
const legMaterial = createCanvas(1, 1);
const earMaterial = createCanvas(1, 1);
const legs = ['legFL', 'legFR', 'legBL', 'legBR'];

function ears({ baseX, tipX, baseY, height, width, roundness = 1, inner, sweep = 0, cup = 0 }) {
    return (side, pose) => {
        const count = 17;
        return Array.from({length: count}, (_, i) => {
            const u = i / (count - 1);
            const x = tipX + (baseX - tipX) * u - sweep * Math.sin(Math.PI * u);
            const spread = pose.splay || 0;
            const pitch = pose.pitch || 0;
            const length = height * (1 - u);
            return {
                x: side * (x + length * Math.sin(spread)),
                y: baseY + length * Math.cos(spread) * Math.cos(pitch),
                z: -2 + length * Math.sin(pitch) + inner * (1 - u) + cup * Math.sin(Math.PI * u),
                hw: roundness + width * Math.sin(Math.PI * u * .72),
                hh: Math.max(1.5,height/15) + u * .4,
                th: 1.4 + u * 3.6,
                a: pitch,
                b: side * spread,
            };
        });
    };
}

function proportions({width, length, legHeight, reach, headPitch = 0, stance}) {
    return (original) => {
        const pose = CatPose.make(original);
        for (const joint of ['pelvis', 'chest', 'head']) {
            pose[joint].x *= width;
            pose[joint].z *= length;
            // Scale the standing height more than poses already close to the floor.
            pose[joint].y += legHeight * Math.min(1, Math.max(0, (pose[joint].y - 9) / 20));
        }
        const upright = Math.max(0, Math.min(1, (Math.min(original.pelvis.y, original.chest.y) - 18) / 9));
        for (const leg of legs) {
            pose[leg].x *= width;
            pose[leg].y *= reach;
            pose[leg].z *= length;
            // Bring the standing paws in under the shoulders and hips.
            pose[leg].x *= 1 + (stance.width - 1) * upright;
            pose[leg].z += stance[leg] * upright;
        }
        pose.head.pitch += headPitch;
        return pose;
    };
}

function foreheadPaint(g, model, rig) {
    // Sample markings in head space so the same blaze and eye patch turn with the head.
    const width = 26, height = 18;
    const cells = [];
    const coord = (x, y) => [-2.7 + x * 5.4 / width, -.38 + y * 1.91 / height];
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const [azimuth, elevation] = coord(col + .5, row + .5);
            const irregular = .06 * Math.sin(elevation * 13) + .04 * Math.cos(azimuth * 11);
            const darkEye = ((azimuth - .61) / .43) ** 2 + ((elevation - .25) / .48) ** 2 < 1 + irregular;
            const darkTemple = ((azimuth - 1.02) / .65) ** 2 + ((elevation - .70) / .68) ** 2 < 1 + irregular;
            const warmCrown = ((azimuth + .70) / .77) ** 2 + ((elevation - .87) / .62) ** 2 < 1 + irregular;
            const backCap = elevation > .78 + .14 * Math.cos(azimuth * 2) && Math.abs(azimuth) > 1.39;
            const dark = darkEye || darkTemple;
            if (!dark && !warmCrown && !backCap) continue;
            const points = [[0,0],[1,0],[1,1],[0,1]].map(([x,y]) => {
                const [angle, vertical] = coord(col + .5 + (x - .5) * 1.12, row + .5 + (y - .5) * 1.12);
                return rig.decal(model, angle, vertical)(0,0);
            });
            if (points.some(p => !p.ok)) continue;
            cells.push({points, color: dark ? '#52454b' : '#ba9578'});
        }
    }
    for (const color of ['#ba9578','#52454b']) {
        g.beginPath();
        for (const cell of cells) {
            if (cell.color !== color) continue;
            cell.points.forEach((p,i) => i ? g.lineTo(p.u,p.v) : g.moveTo(p.u,p.v));
            g.closePath();
        }
        g.fillStyle = color;
        g.fill();
    }
}

function face(g, model, pose, rig, {coat}) {
    const nose = rig.decal(model, 0, -.19);
    const points = [[-2.6, .6], [0, 1.1], [2.6, .6], [0, -1.9]].map(p => nose(...p));
    if (!points.every(p => p.ok) || nose(0, 0).f < .16) return;
    g.fillStyle = coat.nose;
    g.beginPath();
    points.forEach((p, i) => i ? g.lineTo(p.u, p.v) : g.moveTo(p.u, p.v));
    g.closePath();
    g.fill();
}

function shading(g, model, rig, colors) {
    const upper = rig.project(rig.add(model.spine, rig.back(model), 21));
    const lower = rig.project(rig.add(model.spine, rig.back(model), -20));
    if (Math.hypot(upper.x - lower.x, upper.y - lower.y) < 1) return;
    const gradient = g.createLinearGradient(upper.x, upper.y, lower.x, lower.y);
    colors.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    g.fillStyle = gradient;
    g.fillRect(-260, -260, 520, 520);
}

function cheekLight(g, model, rig, color) {
    const brow=rig.project(rig.hp(model, 0, 16, 9));
    const cheek=rig.project(rig.hp(model, 0, -10, 14));
    const radius=Math.max(7, Math.hypot(cheek.x-brow.x, cheek.y-brow.y));
    const gradient=g.createRadialGradient(cheek.x,cheek.y,0,cheek.x,cheek.y,radius);
    gradient.addColorStop(0,color);
    gradient.addColorStop(1,'rgba(225,225,221,0)');
    g.fillStyle=gradient;
    g.fillRect(cheek.x-radius,cheek.y-radius,2*radius,2*radius);
}

function shadeLegs(g, model, rig, color, strength) {
    const feet = legs.map((name, i) => {
        const leg = model[name];
        const hip=rig.project(leg.hip), foot=rig.project(leg.foot), toe=rig.project(leg.toe);
        const dx=foot.x-hip.x, dy=foot.y-hip.y;
        return {mask:1 << (i+1), hip, foot, toe, dx, dy, invLength:1/Math.max(1,dx*dx+dy*dy)};
    });
    const x=Math.floor(Math.min(...feet.flatMap(({hip,toe,foot})=>[hip.x,toe.x,foot.x]))-16);
    const y=Math.floor(Math.min(...feet.map(({hip,foot})=>Math.min(hip.y,foot.y)))-10);
    const w=Math.ceil(Math.max(...feet.flatMap(({hip,toe,foot})=>[hip.x,toe.x,foot.x]))+16)-x;
    const h=Math.ceil(Math.max(...feet.map(({hip,foot})=>Math.max(hip.y,foot.y)))+10)-y;
    legMaterial.width=2*w;
    legMaterial.height=2*h;
    const context=legMaterial.getContext('2d');
    const image=context.createImageData(2*w,2*h);
    const alpha=new Uint8Array(image.width*image.height);
    const [frontLeft,frontRight,backLeft,backRight]=feet;
    const nearFront=Math.max(frontLeft.foot.depth,frontRight.foot.depth);
    const nearBack=Math.max(backLeft.foot.depth,backRight.foot.depth);
    for(const leg of feet){
        leg.shadow=strength*rig.smooth((leg.mask<8?nearFront:nearBack)-leg.foot.depth,2,14);
    }
    for (let row=0;row<image.height;row++) for (let col=0;col<image.width;col++) {
        const px=x+(col+.5)/2,py=y+(row+.5)/2;
        const bodyDepth=rig.depthAt(px,py,30);
        let closest=bodyDepth, behind=-1e9, coveringLeg;
        for(const foot of feet){
            const depth=rig.depthAt(px,py,511 ^ foot.mask);
            if(depth>closest){
                behind=closest;
                closest=depth;
                coveringLeg=foot;
            }else if(depth>behind){
                behind=depth;
            }
        }
        if(!coveringLeg)continue;
        const {hip,dx,dy,invLength,shadow:opacity}=coveringLeg;
        const along=((px-hip.x)*dx+(py-hip.y)*dy)*invLength;
        const visibility=rig.smooth(closest-behind,0,7);
        const shadow=rig.smooth(along,.08,.85)*opacity*visibility;
        alpha[row*image.width+col]=Math.round(shadow*255);
    }
    // Smooth subpixel transitions between visible surfaces.
    for(let row=1;row<image.height-1;row++)for(let col=1;col<image.width-1;col++){
        const i=row*image.width+col;
        const sum=alpha[i]*4+alpha[i-1]+alpha[i+1]+alpha[i-image.width]+alpha[i+image.width];
        image.data[i*4]=color[0];
        image.data[i*4+1]=color[1];
        image.data[i*4+2]=color[2];
        image.data[i*4+3]=Math.round(sum/8);
    }
    context.putImageData(image,0,0);
    g.drawImage(legMaterial,x,y,w,h);
}

function earLining(g, model, pose, rig, geometry, colors) {
    const localX=rig.V(1,0,0), localZ=rig.V(0,0,1);
    const ears = [
        {side:1, part:rig.EARL, pose:pose.earL, colors:colors[0]},
        {side:-1, part:rig.EARR, pose:pose.earR, colors:colors[1] || colors[0]},
    ];
    for (const ear of ears) {
        const pitch=ear.pose.pitch || 0;
        // Turn the lining with the ear and fade it out before it becomes edge-on.
        const frontNormal=rig.rot(localZ,localX,pitch);
        const facing=rig.project(rig.nrm(rig.add(
            rig.add(rig.V(0,0,0),model.headAxes.y,frontNormal.y),
            model.headAxes.z,frontNormal.z))).depth;
        if(facing<=.12)continue;

        const profile=geometry(ear.side,ear.pose);
        const point=(fraction,width)=>{
            const {x,y,z,hw,th,b}=profile[Math.round(fraction*(profile.length-1))];
            const offset=rig.rot(rig.add(rig.V(width*hw,0,0),frontNormal,th*.66),localZ,b);
            return rig.project(rig.hp(model,x+offset.x,y+offset.y,z+offset.z));
        };
        const tip=point(.17,0), bowl=point(.68,0);
        const left=point(.50,-.75), right=point(.50,.75);
        const lowerLeft=point(.68,-.70), lowerRight=point(.68,.70);
        const outline=[tip,bowl,left,right,lowerLeft,lowerRight];
        const x=Math.floor(Math.min(...outline.map(p=>p.x)))-1;
        const y=Math.floor(Math.min(...outline.map(p=>p.y)))-1;
        const w=Math.ceil(Math.max(...outline.map(p=>p.x)))+1-x;
        const h=Math.ceil(Math.max(...outline.map(p=>p.y)))+1-y;
        earMaterial.width=w*2;
        earMaterial.height=h*2;
        const layer=earMaterial.getContext('2d');
        layer.setTransform(2,0,0,2,-2*x,-2*y);
        const tint=layer.createLinearGradient(bowl.x,bowl.y,tip.x,tip.y);
        tint.addColorStop(0,ear.colors[0]);
        tint.addColorStop(1,ear.colors[1]);
        layer.fillStyle=tint;
        layer.beginPath();
        layer.moveTo(tip.x,tip.y);
        layer.quadraticCurveTo(left.x,left.y,lowerLeft.x,lowerLeft.y);
        layer.quadraticCurveTo(bowl.x,bowl.y+1,lowerRight.x,lowerRight.y);
        layer.quadraticCurveTo(right.x,right.y,tip.x,tip.y);
        layer.fill();

        const mask=1<<ear.part;
        const pixels=layer.getImageData(0,0,w*2,h*2);
        const opacity=rig.smooth(facing,.12,.58);
        // Keep the lining inside the visible ear, including when the head overlaps it.
        for(let row=0;row<pixels.height;row++)for(let col=0;col<pixels.width;col++){
            const index=(row*pixels.width+col)*4+3;
            if(!pixels.data[index])continue;
            const px=x+(col+.5)/2, py=y+(row+.5)/2;
            const surface=rig.depthAt(px,py,511 ^ mask);
            const occluder=rig.depthAt(px,py,mask);
            pixels.data[index]*=opacity*rig.smooth(surface-occluder,0,2.5);
        }
        layer.putImageData(pixels,0,0);
        g.drawImage(earMaterial,x,y,w,h);
    }
}

const silverEars=ears({baseX:17,tipX:20,baseY:12,height:18,width:7.6,roundness:2.2,inner:0});
const devonEars=ears({baseX:17.4,tipX:29,baseY:5.8,height:32,width:10.4,roundness:1.25,inner:2.5,sweep:1.9,cup:2.4});
const longhairEars=ears({baseX:17,tipX:19.5,baseY:12,height:20,width:7.9,roundness:2,inner:0});

function shortCurls(g, model, rig) {
    const axis=rig.nrm(rig.sub(model.chest,model.pelvis));
    const up=rig.back(model), across=rig.nrm(rig.cross(up,axis));
    g.strokeStyle='rgba(127,90,69,.24)';
    g.lineCap='round';
    g.lineWidth=.65;
    g.beginPath();
    for (let row=0;row<3;++row) for (let col=0;col<9;++col) {
        const t=(col+.35+.27*Math.sin(row*5+col*3))/9;
        const center=rig.spine(model,t);
        const a=(row-1)*.62+.19*Math.sin(col*2.4+row);
        for (const side of [-1,1]) {
            const normal=rig.add(rig.V(0,0,0),up,Math.cos(.84+a));
            const n=rig.add(normal,across,side*Math.sin(.84+a));
            const p=rig.project(rig.add(center,n,13.1));
            if (rig.depthAt(p.x,p.y,1<<rig.BODY)>p.depth+2.3) continue;
            g.moveTo(p.x-1.4,p.y-.65);
            g.quadraticCurveTo(p.x-.65,p.y+2.5,p.x+1.4,p.y);
        }
    }
    g.stroke();
}

function silverPaint(g, model, pose, rig) {
    shading(g, model, rig, [[0, '#8c9198'], [.46, '#c1c4c7'], [.82, '#e6e5e0'], [1, '#f1efe9']]);
    cheekLight(g,model,rig,'rgba(248,245,233,.88)');
    shadeLegs(g,model,rig,[125,128,137],.31);
    earLining(g,model,pose,rig,silverEars,[['#a49494','#c6b1ad']]);
}

function silverTailPaint(g, model, pose, rig) {
    const points = model.tail.map((point,i)=>({...rig.project(point),radius:model._.tr(i)}));
    const last = points.length - 1;
    const x0=Math.floor(Math.min(...points.map(p=>p.x-p.radius-1)));
    const y0=Math.floor(Math.min(...points.map(p=>p.y-p.radius-1)));
    const w=Math.ceil(Math.max(...points.map(p=>p.x+p.radius+1)))-x0;
    const h=Math.ceil(Math.max(...points.map(p=>p.y+p.radius+1)))-y0;
    const segments=points.slice(0,-1).map((a,i)=>{
        const b=points[i+1], dx=b.x-a.x, dy=b.y-a.y;
        return {a,b,dx,dy,inv:1/Math.max(.001,dx*dx+dy*dy)};
    });
    // The color follows distance along the tail, including around bends and overlaps.
    const scale=2, width=w*scale, height=h*scale;
    tailMaterial.width=width;
    tailMaterial.height=height;
    const context=tailMaterial.getContext('2d');
    const material=context.createImageData(width,height);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const px=x0+(x+.5)/scale, py=y0+(y+.5)/scale;
        let nearest=Infinity, distanceAlong=0, depth=-Infinity;
        for(let j=0;j<last;j++){
            const {a,b,dx,dy,inv}=segments[j];
            const ax=px-a.x,ay=py-a.y;
            const t=rig.clamp((ax*dx+ay*dy)*inv,0,1);
            const d=(ax-t*dx)**2+(ay-t*dy)**2;
            const radius=rig.mix(a.radius,b.radius,t);
            if(d>(radius+1)**2)continue;
            const relative=d/(radius*radius);
            const surface=rig.mix(a.depth,b.depth,t)+Math.sqrt(Math.max(0,radius*radius-d));
            if(relative+.18<nearest || (relative<=nearest+.18 && surface>depth)){
                nearest=relative;distanceAlong=(j+t)/last;depth=surface;
            }
        }
        if(!Number.isFinite(depth) || rig.depthAt(px,py,1<<rig.TAIL)>depth+1.25)continue;
        const dark=Math.min(1,distanceAlong/.93)**1.65;
        const at=(y*width+x)*4;
        material.data[at]=Math.round(192*(1-dark));
        material.data[at+1]=Math.round(195*(1-dark));
        material.data[at+2]=Math.round(198*(1-dark));
        material.data[at+3]=Math.round(255*rig.smooth(distanceAlong,0,.20));
    }
    context.putImageData(material,0,0);
    g.drawImage(tailMaterial,x0,y0,w,h);
}

function devonTail(tail, radius, pose) {
    const relaxed=pose.devonTail?.relaxed ?? 0;
    if (relaxed<=0) return;
    const last=tail.length-1, root=tail[0], tip=tail[last];
    let dx=tip.x-root.x, dz=tip.z-root.z;
    const length=Math.hypot(dx,dz);
    if (length<1) return;
    dx/=length;dz/=length;
    for(let i=1;i<=last;i++){
        const t=i/last;
        const arc=4*t*(1-t);
        const x=root.x+dx*t*62-dz*5*arc;
        const z=root.z+dz*t*62+dx*5*arc;
        const y=i===last?root.y:Math.max(pose.root.y+radius(i),root.y-15*arc);
        tail[i].x+=(x-tail[i].x)*relaxed;
        tail[i].z+=(z-tail[i].z)*relaxed;
        tail[i].y+=(y-tail[i].y)*relaxed;
    }
}

function shoulderPatch(g, model, rig, side, t, color, size) {
    const across = rig.nrm(rig.cross(rig.back(model), rig.sub(model.chest, model.pelvis)));
    const center = rig.add(rig.spine(model, t), across, side * 8);
    const p = rig.project(rig.add(center, rig.back(model), 9));
    if (rig.depthAt(p.x, p.y, 0) > p.depth + 10) return;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(p.x - size, p.y - size * .12);
    g.bezierCurveTo(p.x - size * .7, p.y - size, p.x + size * .7, p.y - size * .82, p.x + size, p.y);
    g.bezierCurveTo(p.x + size * .8, p.y + size * .72, p.x - size * .66, p.y + size * .82, p.x - size, p.y - size * .12);
    g.fill();
}

function devonPaint(g, model, pose, rig) {
    shading(g, model, rig, [[0, '#e1d5c1'], [.56, '#f2e9d7'], [1, '#faf1e1']]);
    shoulderPatch(g, model, rig, 1, .26, '#46404a', 12);
    shoulderPatch(g, model, rig, -1, .60, '#c28860', 9);
    foreheadPaint(g,model,rig);
    shadeLegs(g,model,rig,[175,151,132],.20);
    shortCurls(g,model,rig);
    earLining(g,model,pose,rig,devonEars,[['#aa7776','#dbada9'],['#b8897c','#e3b7a6']]);
}

function furCollar(model, pose, rig) {
    const direction = rig.nrm(rig.sub(model.chest, model.pelvis));
    const across = rig.nrm(rig.cross(rig.back(model), direction));
    const neck = rig.lerpV(model.chest, model.neck, .26);
    const tufts = [];
    for (const side of [-1, 1]) {
        for (let i = 0; i < 4; ++i) {
            const p = rig.add(rig.add(neck, across, side * (15.5 + i * .83)), rig.back(model), 4 - i * 3.6);
            tufts.push({p: rig.add(p, direction, 4 - i * 3.5), r: 8.1 - i * .71});
        }
    }
    const flank=[];
    for (const side of [-1, 1]) {
        for (let i=0;i<4;++i) {
            const t=.08+i*.19;
            const center=rig.add(rig.spine(model,t),across,side*(13.6+i%2*1.5));
            flank.push({p:rig.add(center,rig.back(model),-7-i%2*1.8),r:7.6-i*.5});
        }
    }
    return [tufts,flank];
}

function longhairPaint(g, model, pose, rig) {
    shading(g, model, rig, [[0, '#535963'], [.5, '#69717a'], [1, '#838a93']]);
    const chest = rig.project(model.chest), neck = rig.project(model.neck);
    const glow = g.createRadialGradient(neck.x, neck.y + 5, 1, chest.x, chest.y - 3, 24);
    glow.addColorStop(0, '#989da5');
    glow.addColorStop(.54, 'rgba(139,145,155,.72)');
    glow.addColorStop(1, 'rgba(139,145,155,0)');
    g.fillStyle = glow;
    g.fillRect(chest.x - 36, chest.y - 36, 72, 72);
    cheekLight(g,model,rig,'rgba(155,161,169,.60)');
    shadeLegs(g,model,rig,[38,43,52],.34);
    earLining(g,model,pose,rig,longhairEars,[['#706673','#97838b']]);
    const neckLine=rig.project(rig.lerpV(model.chest,model.neck,.4));
    const nearSide=rig.project(rig.add(model.chest,rig.back(model),-6));
    for(let i=0;i<4;i++){
        const x=neckLine.x+(i-1.5)*5.2, y=neckLine.y+8+i*1.2;
        g.lineCap='round';
        g.strokeStyle=i%2?'rgba(51,56,65,.27)':'rgba(192,198,204,.31)';
        g.lineWidth=1.1;
        g.beginPath();g.moveTo(x-3,y-4);
        g.quadraticCurveTo(x,y+2,nearSide.x+(i-1.5)*5.2,y+7+Math.sin(i)*2);
        g.stroke();
    }
    g.strokeStyle='rgba(168,175,184,.27)';
    g.lineWidth=1.05;
    for(let i=3;i<model.tail.length-1;i+=2){
        const a=rig.project(model.tail[i-1]),b=rig.project(model.tail[i+1]);
        const center=rig.project(model.tail[i]);
        if(rig.depthAt(center.x,center.y,1<<rig.TAIL)>center.depth+5)continue;
        const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
        if(length<3)continue;
        const x=dx/length,y=dy/length;
        for(const side of [-1,1]){
            g.beginPath();
            g.moveTo(center.x-y*side*3,center.y+x*side*3);
            g.quadraticCurveTo(center.x+x*2-y*side*5,center.y+y*2+x*side*5,
                center.x+x*5-y*side*5.8,center.y+y*5+x*side*5.8);
            g.stroke();
        }
    }
}

const silverProportions=proportions({width:1.12,length:1.03,legHeight:.3,reach:.86,headPitch:.025,
    stance:{width:.86,legFL:0,legFR:1.6,legBL:-1,legBR:1.5}});
CatRig.addAnimal('silver', {
    head: .83,
    dim: {skull:[28,21.6,21.2], upper:10, fore:10, thigh:11, shin:10,
        tailLen:53, tailR0:6.5, tailR1:4.1, eyeR:5.1, eyeW:1.45, pupilCloseAt:.14, outline:2},
    body:{pelvis:[18.2,23], mid:[16.7,23.5], chest:[17.6,21.6], neck:[13,14.8],
        front:[7,5.6], back:[[9.5,12.5],[6.4,9.2]], paw:4.9,foot:[4,6.3,4.65],
        floorBridges:false},
    limbDefinition: .9,
    ears:silverEars,
    pose:original=>{
        const pose=silverProportions(original);
        pose.eyes.open*=.81;
        return pose;
    },
    paint:silverPaint, tailPaint:silverTailPaint, face,
    coats:{silver:{label:'银渐层',fur:'#d2d4d3',rim:'#676a70',eye:'#a9b980',lid:'#53594a',
        pupil:'#253125',nose:'#8e6565',mouth:'#7a4d50',spin:[[255,255,255],[92,99,108]]}}
});

const devonProportions=proportions({width:.93,length:1.12,legHeight:8.2,reach:1.2,
    stance:{width:.97,legFL:0,legFR:1.6,legBL:-1.4,legBR:.8}});
CatRig.addAnimal('devon', {
    head:.76,
    dim:{skull:[23.6,18.3,20], upper:13.2, fore:13.4, thigh:13.7, shin:13.6,
        tailLen:68, tailR0:3.45, tailR1:1.25, eyeR:5.2, eyeW:1.55, outline:2.2},
    body:{pelvis:[12.8,15.4],mid:[12,15.7],chest:[13,15],neck:[9.5,11.2],
        front:[4.8,3.65],back:[[6.1,8.8],[3.9,6.1]],paw:3.45,foot:[3.15,4.7,3.55],
        legSegments:12,floorBridges:false},
    limbDefinition: .53,
    ears:devonEars,
    earMelt:2.6,
    pose:original=>{
        const pose=devonProportions(original);
        // The standing pose uses a relaxed tail. Explicit tail choreography can opt out.
        const smooth=t=>{
            const u=Math.max(0,Math.min(1,t));
            return u*u*(3-2*u);
        };
        const relaxed=smooth((Math.min(original.pelvis.y,original.chest.y)-19)/6)*
            smooth((original.tail.lift-.29)/.37);
        pose.tail.lift*=1-relaxed;
        pose.tail.curlUp*=1-relaxed;
        pose.tail.side*=1-.55*relaxed;
        pose.tail.curlSide*=1-.65*relaxed;
        pose.devonTail={relaxed};
        pose.earL.splay+=.045;
        pose.earR.splay-=.055;
        pose.earR.pitch+=.045;
        return pose;
    },
    tailShape:devonTail,
    paint:devonPaint, face,
    coats:{devon:{label:'三花德文',fur:'#f4ead5',rim:'#966a50',eye:'#8fbbd3',lid:'#624939',
        pupil:'#293443',nose:'#bd7e7e',mouth:'#8b4c49',spin:[[255,255,255],[138,83,55]]}}
});

CatRig.addAnimal('longhair', {
    head:.83,
    dim:{skull:[27,20.3,19.8],upper:8.5,fore:8.5,thigh:10,shin:8.5,
        tailLen:54,tailR0:6.7,tailR1:4.9,eyeR:4.9,eyeW:1.55,outline:2},
    body:{pelvis:[16.1,22.3],mid:[14.9,22.4],chest:[16.8,21.3],neck:[15,16],
        front:[6.8,5.4],back:[[9.4,12.5],[6.4,9.1]],paw:4.7,foot:[4,6.1,4.6]},
    limbDefinition: .94,
    ears:longhairEars,
    pose:proportions({width:1.1,length:1.02,legHeight:-4.5,reach:.75,headPitch:.032,
        stance:{width:.86,legFL:0,legFR:1.6,legBL:-1.2,legBR:1.4}}),
    lumps:furCollar,
    tailRadius:(u)=>6.7+3.5*Math.sin(Math.PI*u)-1.8*u,
    paint:longhairPaint, face,
    coats:{longhair:{label:'蓝灰英长',fur:'#717782',rim:'#404651',eye:'#dba352',lid:'#4b3b32',
        pupil:'#30252a',nose:'#464552',mouth:'#754a58',spin:[[255,255,255],[93,99,112]]}}
});

module.exports = ['silver', 'devon', 'longhair'];
