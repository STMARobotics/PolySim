import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {FORWARD,frameRobot,trackRobot,trackingFactor,robotExtent,stationCameraPosition,type DriverView,type RobotExtent} from '../ui/camera-model';
import type {Vec3} from '../contracts/model';

const LENGTH=17.548,WIDTH=8.052,FOV=65,extent:RobotExtent={radius:.6,height:1.2};
/** Largest |x| and |y| of the robot on screen, where 1 is the edge of the frame. */
function onScreen(view:DriverView,eye:Vec3,x:number,y:number,aspect:number,size=extent) {
    const camera=new THREE.PerspectiveCamera(FOV,aspect,.05,100);camera.up.set(0,0,1);camera.position.set(...eye);
    camera.lookAt(eye[0]+Math.cos(view.pitch)*Math.cos(view.yaw),eye[1]+Math.cos(view.pitch)*Math.sin(view.yaw),eye[2]+Math.sin(view.pitch));camera.updateMatrixWorld();
    let across=0,down=0;
    for(let i=0;i<16;i++)for(const z of [0,size.height]){
        const p=new THREE.Vector3(x+size.radius*Math.cos(i*Math.PI/8),y+size.radius*Math.sin(i*Math.PI/8),z);
        assert.ok(p.clone().applyMatrix4(camera.matrixWorldInverse).z<0,'in front of the camera');p.project(camera);
        across=Math.max(across,Math.abs(p.x));down=Math.max(down,Math.abs(p.y));
    }
    return {across,down};
}

test('the camera looks straight ahead while the robot is already in frame',()=>{
    const eye=stationCameraPosition(2,LENGTH,WIDTH);
    for(const [x,y] of [[0,0],[0,2.5],[4,-3],[-3,1]])assert.deepEqual(frameRobot(eye,[x,y],extent,FOV,16/9,.8),FORWARD);
});

test('the robot stays in frame across the field, turning no further than needed',()=>{
    let turned=0,tilted=0;
    for(const station of [1,2,3] as const)for(const aspect of [1.2,16/9,2.2])for(let x=-LENGTH/2+2;x<LENGTH/2;x+=.75)for(let y=-WIDTH/2+.6;y<WIDTH/2;y+=.5){
        const eye=stationCameraPosition(station,LENGTH,WIDTH),view=frameRobot(eye,[x,y],extent,FOV,aspect,.8),seen=onScreen(view,eye,x,y,aspect);
        assert.ok(seen.across<=.801&&seen.down<=.801,`${station} ${x} ${y} ${JSON.stringify(seen)}`);
        // Any turn or tilt must have brought the robot exactly to the limit, never past it toward the middle.
        if(Math.abs(view.yaw)>1e-6){turned++;assert.ok(seen.across>.795);}
        if(Math.abs(view.pitch-FORWARD.pitch)>1e-6){tilted++;assert.ok(seen.down>.795);}
    }
    assert.ok(turned>0&&tilted>0);
});

test('a fast robot cannot outrun the frame, and the view eases back to straight ahead',()=>{
    const eye=stationCameraPosition(2,LENGTH,WIDTH);let view=FORWARD,previous=view,y=-3.4;const x=eye[0]+2.6;
    for(;y<3.4;y+=5/60){
        view=trackRobot(view,eye,[x,y],extent,FOV,16/9,trackingFactor(1/60));
        const seen=onScreen(view,eye,x,y,16/9);assert.ok(seen.across<=.961&&seen.down<=.961);
        if(y>-3.3)assert.ok(Math.abs(view.yaw-previous.yaw)<.08,'no sudden swings');previous=view;
    }
    assert.ok(view.yaw>.1);
    for(let i=0;i<90;i++)view=trackRobot(view,eye,[0,0],extent,FOV,16/9,trackingFactor(1/60));
    assert.ok(Math.abs(view.yaw)<1e-3&&Math.abs(view.pitch-FORWARD.pitch)<1e-3);
});

test('a robot too close to fit is still aimed at, with finite angles',()=>{
    const eye=stationCameraPosition(2,LENGTH,WIDTH),view=frameRobot(eye,[-LENGTH/2+.62,0],{radius:.6,height:1.8},FOV,16/9,.8);
    assert.ok(Number.isFinite(view.yaw)&&Number.isFinite(view.pitch));assert.ok(Math.abs(view.yaw)<1e-6&&view.pitch<-.4&&view.pitch>-1.4);
});

test('the framed size covers raised and offset mechanisms but ignores spinning',()=>{
    const chassis={length:.8,width:.6,height:.2},size:Vec3=[.4,.2,.6];
    assert.deepEqual(robotExtent(chassis,[]),{radius:.5,height:.2});
    const at=(yaw:number)=>robotExtent(chassis,[{position:[.5,0,1],size,yaw}]);
    assert.ok(Math.abs(at(0).height-1.3)<1e-9&&Math.abs(at(0).radius-(.5+Math.hypot(.2,.1)))<1e-9);
    assert.ok(Math.abs(at(0).radius-at(1).radius)<1e-9);
    assert.ok(Math.abs(robotExtent(chassis,[{position:[0,0,1],size,yaw:0,pitch:Math.PI/2}]).height-1.2)<1e-9);
});
