import * as THREE from 'three';
import { FACES, type RobotDocument, type Subsystem } from '../contracts/model';
import {faceStyle} from './face-style';

export const colors = { both:0x398dff, intake: 0x398dff, outtake: 0xf44854, white: 0xe7edf0 };

export function box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, parent: THREE.Object3D, opacity = 1) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshStandardMaterial({ color, roughness: .83, transparent: opacity < 1, opacity }));
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
}

export function addChassis(d:RobotDocument, parent:THREE.Group, bumper=0x4581a3) {
    const b = d.basics;
    box(0, 0, b.height / 2, b.length, b.width, b.height, 0x263b50, parent);
    for (const y of [-1, 1])
        box(0, y * (b.width / 2 + .035), .15, b.length + .08, .09, .18, bumper, parent);
    for (const x of [-1, 1])
        box(x * (b.length / 2 + .035), 0, .15, .09, b.width + .08, .18, bumper, parent);
    for (const x of [-1, 1])
        for (const y of [-1, 1]) {
            const wheel = new THREE.Mesh(new THREE.CylinderGeometry(.0508, .0508, .065, 16), new THREE.MeshStandardMaterial({ color: 0x101820, roughness: .9 }));
            wheel.position.set(x * b.length * .35, y * b.width * .4, .0508);
            wheel.castShadow = true;
            parent.add(wheel);
        }
}

export function subsystemMesh(d:RobotDocument, s:Subsystem, fill={value:0}, driver=false) {
    const materials = FACES.map(f => {
        const style=faceStyle(d.surfaces,s.id,f,driver?s.states?.find(t=>t.isDefault)?.id:undefined);
        const material = new THREE.MeshStandardMaterial({ color: colors[style], roughness: .55, metalness: .08, transparent: !s.solid, opacity: !s.solid ? .8 : 1 });
        const striped={value:style==='both'};
        material.userData.striped=striped;
        material.onBeforeCompile = shader => {
            shader.uniforms.striped=striped;
            shader.uniforms.stripeRed={value:new THREE.Color(colors.outtake)};
            shader.uniforms.inventoryFill = fill;
            shader.uniforms.boxHeight = { value: s.size[2] };
            shader.vertexShader = 'varying vec2 faceUV; varying float inventoryZ;\n' + shader.vertexShader;
            shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nfaceUV=uv; inventoryZ=position.z;');
            shader.fragmentShader = 'varying vec2 faceUV; varying float inventoryZ; uniform bool striped; uniform vec3 stripeRed; uniform float inventoryFill; uniform float boxHeight;\n' + shader.fragmentShader;
            shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\nif(striped && fract((faceUV.x+faceUV.y)*7.0)<0.5)diffuseColor.rgb=stripeRed;\nif(inventoryFill>0.0 && inventoryZ<=-boxHeight*0.5+boxHeight*inventoryFill){diffuseColor.rgb=vec3(1.0,0.78,0.02);diffuseColor.a=1.0;}');
        };
        material.customProgramCacheKey = () => 'polysim-inventory-v2';
        return material;
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...s.size), materials);
    mesh.position.set(...s.position);
    mesh.rotation.set(s.roll ?? 0,s.pitch ?? 0,s.yaw,'ZYX');
    mesh.userData.baseSize=[...s.size];
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.id = s.id;
    return mesh;
}
