import {addChassis,box,colors,subsystemMesh} from './robot-mesh';
import {faceStyle} from './face-style';
import {snapPosition,snapMetres} from '../contracts/inch-grid';
import {nearestActionFace,type FaceTarget} from './face-target';
import {outputTrajectories} from './trajectory';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { inventoryFraction, resizedDimensions } from './editor-model';
import { openArea, type Box } from './open-area';
import { stationCameraPosition, trackingFactor, trackRobot, robotExtent, FORWARD, type DriverView, configureEditOrbit, anchorOrbit, orbitPoint, type DriverStation } from './camera-model';
import { FACES, type RobotDocument, type Face, type Vec3 } from '../contracts/model';
import {seasonFor} from '../seasons/registry';
import {scoringPlanes} from '../simulation/field';
import type { Snapshot } from '../simulation/protocol';
import { RenderProfile } from './render-profile';
import { RenderFrames, PLAYBACK_DELAY, blendParts, blendYaw } from './render-frames';
import {OtherRobots,ALLIANCE_COLORS} from './other-robots';
import type {Entrant} from '../contracts/match';
import {RAPIER,startPose} from '../simulation/runtime';
import {OuttakePreview} from '../simulation/outtake-preview';
import {crossSection,GhostPlane,Guides,guidesFor} from './guides';
import {pieceGeometry} from './piece-geometry';
import {instancedBoxes} from './instanced-boxes';
import {orientation} from '../contracts/geometry';

/** The colors of the arrows that move a subsystem. */
const ARROWS={X:0xf34855,Y:0xffd135,Z:0x368cff};
export class Viewport {
    scene = new THREE.Scene();
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    controls: OrbitControls;
    transform: TransformControls;
    robot = new THREE.Group();
    blocks = new THREE.Group();
    balls = new THREE.Group();
    private ray = new THREE.Raycaster();
    private orbitAnchor?:()=>void;
    private pointer = new THREE.Vector2();
    private meshes = new Map<string, THREE.Mesh>();
    private frames = new RenderFrames();
    private pieceMeshes=new Map<string,THREE.InstancedMesh>();
    private fieldVisual=new THREE.Group();
    private scoringVisual=new THREE.Group();
    private fieldMeshes=new Map<string,THREE.Mesh>();
    private fieldFills=new Map<string,THREE.Mesh>();
    private fieldEditing=false;
    private scopeCamera?:{position:THREE.Vector3;target:THREE.Vector3};
    private fieldSeason='';
    private instanceTransform = new THREE.Object3D();
    private fromRotation = new THREE.Quaternion();
    private toRotation = new THREE.Quaternion();
    private aim = new THREE.Vector3();
    private selection?: THREE.LineSegments;
    private arcs = new Map<string,THREE.LineSegments>();
    private arcKey='';
    private frameGeometry?:Snapshot['subsystems'];
    private seat?:Entrant;
    private others?:OtherRobots;
    /** A bottom-right corner to keep free, so the camera frames things beside it. */
    panel?:()=>Box|undefined;
    private glide?:{start:number;from:THREE.Vector3;fromTarget:THREE.Vector3;to:THREE.Vector3;toTarget:THREE.Vector3};
    /** In a match on another computer, says each display frame where to draw this player's robot. */
    livePose?:(now:number)=>{x:number;y:number;yaw:number}|undefined;
    private document?: RobotDocument;
    private guides = new Guides();
    private ghostPlane = new GhostPlane();
    private showGuides = false;
    private preview?: OuttakePreview;
    private previewing = '';
    private previewStuck = false;
    /** Called once when a simulated outtake cannot release anything. */
    onPreviewStuck?: () => void;
    private selected = '';
    private actionHighlight?:THREE.Mesh;
    private actionHighlightKey='';
    private faceGlow?:{owner:THREE.Mesh;plates:THREE.Mesh[]};
    private assigningAction=false;
    private resizeObserver: ResizeObserver;
    private drawStart?: THREE.Vector3;
    private ghost?: THREE.Mesh;
    private down = [0, 0];
    private transformGesture = false;
    private transformStart?: {
        rotation: THREE.Quaternion;
        position: Vec3;
        size: Vec3;
    };
    private fillUniforms = new Map<string, {
        value: number;
    }>();
    private fillCaps = new Map<string, THREE.Mesh>();
    private station: DriverStation = 2;
    private driverView: DriverView = FORWARD;
    private driverEye = new THREE.Vector3();
    private lastFrame = performance.now();
    private editCamera?: {
        position: THREE.Vector3;
        target: THREE.Vector3;
        fov: number;
    };
    private textLabels: {
        canvas: HTMLCanvasElement;
        texture: THREE.CanvasTexture;
        text: string;
        color: string;
    }[] = [];
    drawing = false;
    driver = false;
    editing = true;
    private profile = new RenderProfile();
    constructor(private host: HTMLElement, private onSelect: (id: string, face?: Face) => void, private onDraw: (position: Vec3, size: Vec3) => void, private onGeometry: (id: string, position: Vec3, size: Vec3, rotation?: Vec3) => void) {
        THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
        this.scene.background = new THREE.Color(0x0a172b);
        this.scene.fog = new THREE.Fog(0x0a172b, 20, 45);
        this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.append(this.renderer.domElement);
        this.camera = new THREE.PerspectiveCamera(43, 1, 0.05, 100);
        this.camera.position.set(-6.5, -5.5, 4.8);
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.configureOrbit();
        this.controls.target.set(-1.4, 0, 0.25);
        this.controls.enableDamping = true;
        this.controls.maxPolarAngle = Math.PI - .01;
        this.controls.minDistance = 1;
        this.controls.maxDistance = 30;
        this.transform = new TransformControls(this.camera, this.renderer.domElement);
        this.transform.setSpace('local');
        this.transform.setSize(.85);
        this.transform.setColors(ARROWS.X,ARROWS.Y,ARROWS.Z,0xffffff);
        this.transform.setTranslationSnap(.0127);
        this.transform.setScaleSnap(null);
        this.scene.add(this.transform.getHelper());
        this.transform.addEventListener('dragging-changed', event => { this.controls.enabled = !event.value && !this.drawing && !this.driver; this.drawGhostPlane(); });
        this.transform.addEventListener('mouseDown', () => {
            this.transformGesture = true;
            const block = this.document?.subsystems.find(s => s.id === this.transform.object?.userData.id) ?? this.document?.field?.scoringElements.find(s=>s.id===this.transform.object?.userData.id) ?? this.document?.field?.sources.map(s=>({...s,size:[.12,.12,.12] as Vec3})).find(s=>s.id===this.transform.object?.userData.id);
            if (block)
                this.transformStart = { rotation:this.transform.object!.quaternion.clone(), position: [...block.position], size: [...block.size] };
        });
        this.transform.addEventListener('objectChange',()=>{
            const object=this.transform.object,start=this.transformStart;if(!object||!start)return;
            if(this.transform.getMode()==='scale') {
                const size=resizedDimensions(start.size,object.scale.toArray() as Vec3,object.userData.field?12:3);
                object.scale.set(size[0]/start.size[0],size[1]/start.size[1],size[2]/start.size[2]);
            } else if(this.transform.getMode()==='translate')object.position.set(...(object.userData.field ? object.position.toArray().map(v=>snapMetres(v,-50,50)) as Vec3 : snapPosition(object.position.toArray() as Vec3)));
            this.drawGhostPlane();
        });
        this.transform.addEventListener('mouseUp', () => {
            const object = this.transform.object, start = this.transformStart;
            this.transformStart = undefined;
            if (!object || !start)
                return;
            if(this.transform.getMode()==='rotate'){
                if(start.rotation.angleTo(object.quaternion)>1e-7){
                    const angles=new THREE.Euler().setFromQuaternion(object.quaternion,'ZYX');
                    this.onGeometry(object.userData.id,start.position,start.size,[angles.x,angles.y,angles.z]);
                }
                return;
            }
            const position = (object.userData.field ? object.position.toArray().map(v=>snapMetres(v,-50,50)) as Vec3 : snapPosition(object.position.toArray() as Vec3));
            const size = resizedDimensions(start.size,object.scale.toArray() as Vec3,object.userData.field?12:3);
            if (position.some((n, i) => n !== start.position[i]) || size.some((n, i) => n !== start.size[i]))
                this.onGeometry(object.userData.id, position, size);
        });
        this.scene.add(new THREE.HemisphereLight(0xd4e8ff, 0x344035, 2.5));
        const light = new THREE.DirectionalLight(0xfff0d6, 3);
        light.position.set(-3, -5, 12);
        light.castShadow = true;
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.camera.left = -10;
        light.shadow.camera.right = 10;
        light.shadow.camera.top = 8;
        light.shadow.camera.bottom = -8;
        light.shadow.normalBias = 0.025;
        this.scene.add(light);
        this.makeField();
        document.fonts.load('40px "Mona Sans"').then(() => { for (const label of this.textLabels)
            this.paintLabel(label); }).catch(() => { });
        this.robot.add(this.blocks, this.guides, this.ghostPlane);
        this.scene.add(this.robot, this.balls);
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(host);
        this.resize();
        const canvas = this.renderer.domElement;
        canvas.addEventListener('contextmenu', e => {
            e.preventDefault();
        });
        canvas.addEventListener('wheel',()=>{this.orbitAnchor=this.glide=undefined;},{capture:true,passive:true});
        canvas.addEventListener('pointerdown', e => {
            this.orbitAnchor=this.glide=undefined;
            if(this.editing && !this.driver && this.controls.enabled && e.button===2 && !e.ctrlKey && !e.metaKey && !e.shiftKey){
                this.camera.updateMatrixWorld();
                this.coords(e);
                const roots=[this.blocks,this.balls,this.fieldVisual];
                if(this.fieldEditing)roots.push(this.scoringVisual);
                const pivot=orbitPoint(this.ray,this.camera,this.controls.target,roots);
                this.orbitAnchor=anchorOrbit(this.camera,this.controls.target,pivot);
            }
            this.down = [e.clientX, e.clientY];
            if (this.drawing && e.button === 0) {
                this.drawStart = this.ground(e);
                canvas.setPointerCapture(e.pointerId);
            }
        });
        canvas.addEventListener('pointermove', e => {
            if (!this.drawStart)
                return;
            const end = this.ground(e);
            if (!end)
                return;
            this.updateGhost(end);
        });
        canvas.addEventListener('pointerup', e => {
            if (this.driver)
                return;
            if (this.transformGesture) {
                this.transformGesture = false;
                return;
            }
            if (this.drawStart) {
                const end = this.ground(e), start = this.drawStart;
                this.drawStart = undefined;
                if (this.ghost) {
                    this.scene.remove(this.ghost);
                    this.ghost.geometry.dispose();
                    (this.ghost.material as THREE.Material).dispose();
                    this.ghost = undefined;
                }
                if (end && end.distanceTo(start) > 0.08) {
                    const size: Vec3 = [Math.max(.1, Math.abs(end.x - start.x)), Math.max(.1, Math.abs(end.y - start.y)), .35];
                    const pose = this.robot.position;
                    this.onDraw([Math.round(((start.x + end.x) / 2 - pose.x) * 20) / 20, Math.round(((start.y + end.y) / 2 - pose.y) * 20) / 20, .45], size.map(n => Math.round(n * 20) / 20) as Vec3);
                }
                return;
            }
            if (e.button === 0 && Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]) < 5)
                this.hit(e, false);
            if (this.editing && e.button === 2 && Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]) < 5)
                this.hit(e, true);
        });
        this.renderer.setAnimationLoop(now => {
            // The display's own frame time: the callback can start late by varying amounts.
            const dt = Math.max(0, now - this.lastFrame) / 1000;
            this.lastFrame = now;
            if (!host.clientWidth || !host.clientHeight)
                return;
            this.animateSnapshot(now);
            this.animatePreview(dt);
            if (this.driver) {
                const alpha = trackingFactor(dt);
                this.camera.position.lerp(this.driverEye, alpha);
                this.aimDriver(alpha);
            }
            else {
                if (this.glide) {
                    const {start,from,fromTarget,to,toTarget}=this.glide,t=Math.max(0,Math.min(1,(now-start)/600)),ease=t*t*(3-2*t);
                    this.camera.position.lerpVectors(from,to,ease);this.controls.target.lerpVectors(fromTarget,toTarget,ease);
                    if(t===1)this.glide=undefined;
                }
                this.controls.update();
            }
            const renderStart = performance.now();
            this.renderer.render(this.scene, this.camera);
            this.profile.frame(dt, performance.now() - renderStart, this.renderer.getPixelRatio(), host.clientWidth, host.clientHeight);
        });
    }
    private configureOrbit(){
        configureEditOrbit(this.controls);
        this.controls.addEventListener('change',()=>this.orbitAnchor?.());
    }
    private label(text: string, x: number, y: number, z: number, size = .45, color = '#c8d8e3') {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 96;
        const texture = new THREE.CanvasTexture(canvas);
        const label = { canvas, texture, text, color };
        this.textLabels.push(label);
        this.paintLabel(label);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
        sprite.position.set(x, y, z);
        sprite.scale.set(size * 5.3, size, 1);
        this.scene.add(sprite);
    }
    private paintLabel(label: {
        canvas: HTMLCanvasElement;
        texture: THREE.CanvasTexture;
        text: string;
        color: string;
    }) {
        const c = label.canvas.getContext('2d')!;
        c.clearRect(0, 0, 512, 96);
        c.font = '500 36px "Mona Sans"';
        c.fillStyle = label.color;
        c.textAlign = 'center';
        c.fillText(label.text, 256, 60);
        label.texture.needsUpdate = true;
    }
    private makeField() {
        const season=seasonFor(this.document?.seasonId ?? 'practice-balls');if(this.fieldSeason===season.id)return;this.fieldSeason=season.id;
        this.disposeGroup(this.fieldVisual);this.scene.add(this.fieldVisual,this.scoringVisual);
        const solids=instancedBoxes([{position:[0,0,-.08],size:[season.length,season.width,.16],rotation:orientation(0),color:0x203750},...season.geometry.map(g=>({position:g.position,size:g.size,rotation:orientation(g.yaw ?? 0,g.pitch,g.roll),color:g.color}))],new THREE.MeshStandardMaterial({roughness:.83}));
        solids.castShadow=solids.receiveShadow=true;this.fieldVisual.add(solids);
        const grid=new THREE.GridHelper(season.length,36,0x4b6c92,0x2b455f);grid.rotation.x=Math.PI/2;grid.position.z=.006;grid.scale.z=season.width/season.length;this.fieldVisual.add(grid);
        for(const [id,mesh] of this.pieceMeshes){this.balls.remove(mesh);mesh.geometry.dispose();(mesh.material as THREE.Material).dispose();mesh.dispose();}this.pieceMeshes.clear();
        for(const type of season.pieceTypes){const mesh=new THREE.InstancedMesh(pieceGeometry(type),new THREE.MeshStandardMaterial({color:type.color,roughness:.7}),256);mesh.castShadow=true;mesh.frustumCulled=false;mesh.count=0;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);this.pieceMeshes.set(type.id,mesh);this.balls.add(mesh);}
        this.placeEye();
    }
    setGuides(on: boolean) { this.showGuides = on; this.drawGuides(); }
    private drawGuides() { this.guides.show(this.showGuides && !this.driver && !this.fieldEditing ? this.document : undefined); }
    /** With Guides on, moving a subsystem along one arrow shows the plane its center is on. */
    private drawGhostPlane() {
        const {object,axis,dragging}=this.transform,color=ARROWS[axis as keyof typeof ARROWS] as number|undefined;
        this.ghostPlane.visible=false;
        if(!this.showGuides||this.fieldEditing||!dragging||!object||!this.document||color===undefined||this.transform.getMode()!=='translate')return;
        const normal=new THREE.Vector3().setComponent('XYZ'.indexOf(axis!),1).applyQuaternion(object.quaternion);
        this.ghostPlane.show(crossSection(guidesFor(this.document),object.position.toArray(),normal.toArray()),color);
    }
    /** Fires one outtake of the parked robot until called again without one. */
    simulateOuttake(id = '') {
        if (id === this.previewing) return;
        this.previewing = id; this.previewStuck = false;
        if (this.preview) { this.preview.dispose(); this.preview = undefined; this.updatePieces(this.fieldPieces()); }
        if (id) void RAPIER.init().then(() => {
            if (this.previewing === id && !this.preview && this.document) this.preview = new OuttakePreview(this.document, startPose(seasonFor(this.document.seasonId)));
        });
    }
    private animatePreview(dt: number) {
        if (!this.preview) return;
        this.preview.advance(dt, this.previewing);
        this.updatePieces([...this.fieldPieces(), ...this.preview.pieces]);
        if (this.preview.stuck !== this.previewStuck) { this.previewStuck = this.preview.stuck; if (this.previewStuck) this.onPreviewStuck?.(); }
    }
    setFieldEditing(on:boolean){
        if(on===this.fieldEditing)return;
        this.orbitAnchor=undefined;this.fieldEditing=on;
        if(on){const season=seasonFor(this.document?.seasonId ?? 'practice-balls');this.scopeCamera={position:this.camera.position.clone(),target:this.controls.target.clone()};this.controls.target.set(0,0,.5);this.camera.position.set(-season.length*.65,-season.width*1.1,season.length*.7);this.camera.lookAt(this.controls.target);this.controls.update();}
        else if(this.scopeCamera){if(!this.driver){this.camera.position.copy(this.scopeCamera.position);this.controls.target.copy(this.scopeCamera.target);this.controls.update();}this.scopeCamera=undefined;}
    }
    private renderScoring() {
        this.disposeGroup(this.scoringVisual);this.fieldMeshes.clear();this.fieldFills.clear();
        const goals=this.document?.field?.scoringElements ?? [];
        if(!this.fieldEditing){
            // Only Field editing needs individually selectable receivers.
            if(!goals.length)return;
            this.scoringVisual.add(
                instancedBoxes(goals.map(g=>({position:g.position,size:g.size,rotation:orientation(g.yaw,g.pitch,g.roll)})),new THREE.MeshBasicMaterial({color:0x567ba8,wireframe:true,transparent:true,opacity:.18})),
                instancedBoxes(goals.flatMap(scoringPlanes),new THREE.MeshBasicMaterial({color:0xffd348,transparent:true,opacity:.12,depthWrite:false})));
            for(const goal of goals){
                const anchor=new THREE.Group();anchor.position.set(...goal.position);anchor.rotation.set(goal.roll,goal.pitch,goal.yaw,'ZYX');
                const fill=new THREE.Mesh(new THREE.BoxGeometry(...goal.size),new THREE.MeshBasicMaterial({color:0xffd348,transparent:true,opacity:.7}));fill.visible=false;
                anchor.add(fill);this.scoringVisual.add(anchor);this.fieldFills.set(goal.id,fill);
            }
            return;
        }
        for(const goal of goals) {
            const group=new THREE.Group();group.position.set(...goal.position);group.rotation.set(goal.roll,goal.pitch,goal.yaw,'ZYX');this.scoringVisual.add(group);
            const selected=this.fieldEditing&&(goal.id===this.selected||goal.surfaces.some(s=>s.id===this.selected));
            const mesh=new THREE.Mesh(new THREE.BoxGeometry(...goal.size),new THREE.MeshBasicMaterial({color:selected?0xffd348:0x567ba8,wireframe:true,transparent:true,opacity:selected?1:this.fieldEditing?.65:.18}));group.add(mesh);
            // Editable box itself owns the world transform; face indicators stay relative to it.
            group.remove(mesh);this.scoringVisual.remove(group);mesh.position.copy(group.position);mesh.rotation.copy(group.rotation);this.scoringVisual.add(mesh);
            mesh.userData={id:goal.id,baseSize:[...goal.size],field:true};this.fieldMeshes.set(goal.id,mesh);
            for(const plane of scoringPlanes(goal)){const face=new THREE.Mesh(new THREE.BoxGeometry(...plane.size),new THREE.MeshBasicMaterial({color:0xffd348,transparent:true,opacity:this.fieldEditing?.28:.12,depthWrite:false}));face.position.set(plane.position[0]-goal.position[0],plane.position[1]-goal.position[1],plane.position[2]-goal.position[2]);face.position.applyQuaternion(mesh.quaternion.clone().invert());mesh.add(face);}
            const fill=new THREE.Mesh(new THREE.BoxGeometry(...goal.size),new THREE.MeshBasicMaterial({color:0xffd348,transparent:true,opacity:.7}));fill.visible=false;mesh.add(fill);this.fieldFills.set(goal.id,fill);
            if(this.fieldEditing&&(goal.id===this.selected||goal.surfaces.some(s=>s.id===this.selected)))this.transform.attach(mesh);
        }
        if(this.fieldEditing)for(const source of this.document?.field?.sources ?? []) {const anchor=new THREE.Object3D();anchor.position.set(...source.position);anchor.userData={id:source.id,baseSize:[.12,.12,.12],field:true};this.scoringVisual.add(anchor);if(source.id===this.selected)this.transform.attach(anchor);}
    }
    private disposeGroup(group: THREE.Group) {
        group.traverse(o => {
            if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
                o.geometry.dispose();
                for (const m of Array.isArray(o.material) ? o.material : [o.material])
                    m.dispose();
                if (o instanceof THREE.InstancedMesh) o.dispose();
            }
        });
        group.clear();
    }
    setDocument(d: RobotDocument, selected: string) {
        this.highlightActionFace();
        this.transform.detach();
        this.ghostPlane.visible=false;
        this.document = d;this.makeField();this.frameGeometry=undefined;this.arcKey='';
        this.selected = selected;
        this.preview?.setRobot(d);this.drawGuides();
        this.disposeGroup(this.blocks);
        this.meshes.clear();
        this.fillUniforms.clear();
        this.fillCaps.clear();
        this.selection = undefined;
        addChassis(d,this.blocks,this.seat&&ALLIANCE_COLORS[this.seat.alliance]);
        for (const s of d.subsystems) {
            const fill = { value: 0 };
            this.fillUniforms.set(s.id, fill);
            const mesh = subsystemMesh(d,s,fill,this.driver);
            this.blocks.add(mesh);
            this.meshes.set(s.id, mesh);
            const cap = new THREE.Mesh(new THREE.PlaneGeometry(s.size[0], s.size[1]), new THREE.MeshStandardMaterial({ color: 0xffc705, roughness: .55, side: THREE.DoubleSide }));
            cap.visible = false;
            mesh.add(cap);
            this.fillCaps.set(s.id, cap);
            const edge = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: 0x7a919f, transparent: true, opacity: .5 }));
            mesh.add(edge);
            const surface = d.surfaces.find(a => a.id === selected);
            if (s.id === selected || surface?.owner === s.id) {
                const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: 0xf7c56a, depthTest: false }));
                line.scale.setScalar(1.025);
                line.renderOrder = 5;
                mesh.add(line);
                this.selection = line;
                this.transform.attach(mesh);
            }
        }
        this.renderScoring();
        this.resetPose();
        this.previewArc();
        this.refreshTransform();
        // Build shaders for hidden parts now, not when the first piece is picked up or scored.
        if (this.driver) this.renderer.compile(this.scene, this.camera);
    }
    private previewArc() {
        if(!this.document)return;
        const geometry=this.frameGeometry,subs=this.document.subsystems.map(s=>({...s,...geometry?.find(g=>g.id===s.id)}));
        const surfaces=this.document.surfaces.filter(a=>{const state=geometry?.find(s=>s.id===a.owner)?.stateId;return a.type==='outtake'&&(!state||!a.stateId||state===a.stateId);});
        const key=JSON.stringify([subs.map(s=>[s.id,s.position,s.size,s.yaw,s.pitch,s.roll]),surfaces]);
        if(key===this.arcKey)return;this.arcKey=key;
        const live=new Set(surfaces.map(s=>s.id));
        for(const [id,line] of this.arcs)if(!live.has(id)){this.robot.remove(line);line.geometry.dispose();(line.material as THREE.Material).dispose();this.arcs.delete(id);}
        for(const surface of surfaces) {
            const sub=subs.find(s=>s.id===surface.owner);if(!sub)continue;
            const values:number[]=[];
            for(const points of outputTrajectories(sub,surface,seasonFor(this.document.seasonId).pieceTypes.filter(p=>!surface.accepts||surface.accepts.includes(p.id)).map(p=>p.radius)))for(let i=1;i<points.length;i++)values.push(...points[i-1],...points[i]);
            let line=this.arcs.get(surface.id);
            if(!line){line=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({color:0xffd348,dashSize:.012,gapSize:.045,transparent:true,opacity:.85}));this.arcs.set(surface.id,line);this.robot.add(line);}
            const attr=line.geometry.getAttribute('position');
            if(attr?.array.length===values.length){(attr.array as Float32Array).set(values);attr.needsUpdate=true;}
            else line.geometry.setAttribute('position',new THREE.Float32BufferAttribute(values,3));
            line.geometry.computeBoundingSphere();line.computeLineDistances();
        }
    }
    resetPose() {
        this.frames.clear();
        const start=startPose(seasonFor(this.document?.seasonId ?? 'practice-balls'),this.seat);
        this.robot.position.set(start.x, start.y, 0);
        this.robot.rotation.z = start.yaw;
        this.updatePieces(this.fieldPieces());
        this.frameGeometry=undefined;this.arcKey='';this.previewArc();
    }
    private fieldPieces(): Snapshot['pieces'] { return seasonFor(this.document?.seasonId ?? 'practice-balls').pieces.map(p => ({ id:p.id,type:p.type,position:p.position,rotation:[0,0,0,1] })); }
    /** Shows every robot in a match from this player's station, or goes back to one robot. */
    setMatch(entrants?:readonly Entrant[],me=0,remote=false) {
        this.others?.dispose();this.others=undefined;
        this.seat=entrants?.[me];
        this.frames.delay=remote?85:PLAYBACK_DELAY;
        if(entrants){this.others=new OtherRobots(entrants,me);this.scene.add(this.others.group);}
        if(this.seat)this.setDocument(this.seat.document,'');
        if(this.driver){this.setDriveView(true,this.seat?.station ?? this.station);this.camera.position.copy(this.driverEye);this.driverView=FORWARD;this.aimDriver(1);}
    }
    // Red drives from the opposite wall, looking back down the field.
    private get side(){return this.seat?.alliance==='red'?-1:1;}
    private placeEye() {
        const season=seasonFor(this.document?.seasonId ?? 'practice-balls'),[x,y,z]=stationCameraPosition(this.station,season.length,season.width);
        this.driverEye.set(x*this.side,y*this.side,z);
    }
    update(s: Snapshot) {
        this.frames.push(s, performance.now());
        if (s.timing && this.profile) this.profile.physics = s.timing;
        const counts = new Map<string, number>();
        for (const token of s.tokens) counts.set(token.owner, (counts.get(token.owner) ?? 0) + 1);
        for (const block of this.document?.subsystems ?? []) {
            const uniform = this.fillUniforms.get(block.id), fraction = inventoryFraction((s.fills?.[block.id] ?? counts.get(block.id) ?? 0), s.subsystems?.find(g=>g.id===block.id)?.capacity ?? block.capacity);
            if (uniform)
                uniform.value = fraction;
            const cap = this.fillCaps.get(block.id);
            if (cap) {
                cap.visible = fraction > 0 && fraction < 1;
                cap.position.z = -block.size[2] / 2 + block.size[2] * fraction;
            }
        }
        for(const row of s.fieldInventory ?? []){const goal=this.document?.field?.scoringElements.find(g=>g.id===row.element),fill=this.fieldFills.get(row.element);if(!goal||!fill)continue;const f=Math.min(1,row.pieces.length/goal.capacity);fill.visible=f>0;fill.scale.z=f;fill.position.z=-goal.size[2]/2+goal.size[2]*f/2;}
    }
    actionTarget(x:number,y:number,valid:(owner:string,face:Face)=>boolean) {
        if(!this.editing||this.driver)return;
        return nearestActionFace(this.camera,[...(this.fieldEditing?this.fieldMeshes:this.meshes).values()],this.renderer.domElement.getBoundingClientRect(),x,y,valid);
    }
    setActionDragging(on:boolean) {
        this.assigningAction=on;this.controls.enabled=!on&&!this.driver&&!this.drawing;this.refreshTransform();
    }
    highlightActionFace(target?:FaceTarget) {
        const key=target?target.owner+':'+target.face:'';if(key===this.actionHighlightKey)return;
        this.actionHighlightKey=key;
        if(this.actionHighlight){this.actionHighlight.removeFromParent();this.actionHighlight.geometry.dispose();(this.actionHighlight.material as THREE.Material).dispose();this.actionHighlight=undefined;}
        if(!target)return;const mesh=(this.fieldEditing?this.fieldMeshes:this.meshes).get(target.owner);if(!mesh)return;
        this.actionHighlight=this.facePlate(mesh,target.face,.6);
    }
    /** A yellow plate over one face of a subsystem, or a little larger to look like a halo. */
    private facePlate(mesh:THREE.Mesh,face:Face,opacity:number,grow=1) {
        const base=mesh.userData.baseSize as Vec3,axis='XYZ'.indexOf(face[1]),sign=face[0]==='+'?1:-1;
        const plate=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial({color:0xffdc45,transparent:true,opacity,depthWrite:false}));
        plate.scale.set(...base).multiplyScalar(grow);plate.scale.setComponent(axis,.004);plate.position.setComponent(axis,sign*(base[axis]/2+.003));mesh.add(plate);
        return plate;
    }
    /** Makes a face glow yellow, from 0 for not at all to 1. */
    glowFace(id:string,face:Face,strength:number) {
        const mesh=this.meshes.get(id);
        if(this.faceGlow&&(!strength||this.faceGlow.owner!==mesh)) {
            for(const plate of this.faceGlow.plates){plate.removeFromParent();plate.geometry.dispose();(plate.material as THREE.Material).dispose();}
            this.faceGlow=undefined;
        }
        if(!strength||!mesh)return;
        this.faceGlow??={owner:mesh,plates:[1,1.14,1.3].map(grow=>this.facePlate(mesh,face,0,grow))};
        this.faceGlow.plates.forEach((plate,i)=>{(plate.material as THREE.Material).opacity=strength*[.9,.4,.22][i];});
    }
    /** Moves the camera beside any panel to show the robot with room to build in front, or the whole dotted line of one of its outtakes. */
    look(path?:string,withGuides=false) {
        if(this.driver||!this.document||!(this.camera instanceof THREE.PerspectiveCamera))return;
        this.orbitAnchor=undefined;
        const points=path&&this.pathPoints(path)||[],{length,width}=this.document.basics;
        const box=new THREE.Box3().setFromPoints(points);
        for(const x of [-length/2,length/2+.3])for(const y of [-width/2,width/2])for(const z of [0,.8])box.expandByPoint(new THREE.Vector3(x,y,z).add(this.robot.position));
        if(withGuides&&this.guides.children.length)box.union(new THREE.Box3().setFromObject(this.guides));
        const ball=box.getBoundingSphere(new THREE.Sphere()),view=this.renderer.domElement.getBoundingClientRect(),panel=this.panel?.();
        // Beside the inspector the panel can be at any height, so the robot goes left of it when there is room.
        const free=openArea(view,panel&&!points.length&&panel.left-view.left>=240?{...panel,top:view.top}:panel,[1,1]);
        if(!view.width||!view.height)return;
        // Far enough back to fit the free part of the view.
        const tall=Math.tan(THREE.MathUtils.degToRad(this.camera.fov/2)),distance=Math.max(1.2,ball.radius/tall/(Math.min(free.width,free.height)/view.height));
        const from=(back:THREE.Vector3)=>{
            const right=new THREE.Vector3(0,0,1).cross(back).normalize(),up=back.clone().cross(right);
            const target=ball.center.clone().addScaledVector(right,(view.width-free.width)/view.height*tall*distance).addScaledVector(up,-(view.height-free.height)/view.height*tall*distance);
            return {target,to:target.clone().addScaledVector(back,distance)};
        };
        // Side on for a dotted line. The robot is seen from the front right, or further around when the field is in the way.
        const angle=(around:number,above:number)=>new THREE.Vector3(Math.cos(above)*Math.cos(around),Math.cos(above)*Math.sin(around),Math.sin(above));
        let best=from(new THREE.Vector3(.3,-1,.3).normalize());
        if(!points.length) {
            let least=Infinity;
            for(const above of [.43,.7])for(const around of [-.72,-.95,-1.2,.72,.95,1.2]) {
                const next=from(angle(around,above)),hidden=this.hidden(next.to,box);
                if(hidden<least){least=hidden;best=next;}
            }
        }
        const {target,to}=best,still=matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.glide={start:performance.now()-(still?1e4:0),from:this.camera.position.clone(),fromTarget:this.controls.target.clone(),to,toTarget:target};
    }
    /** How many points of a box the field hides from a camera there. */
    private hidden(camera:THREE.Vector3,box:THREE.Box3) {
        const ray=new THREE.Raycaster(),middle=box.getCenter(new THREE.Vector3());ray.params.Line.threshold=0;
        return [0,1,2,3,4,5,6,7].filter(i=>{
            const point=new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).lerp(middle,.25),way=point.clone().sub(camera);
            ray.far=way.length();ray.set(camera,way.normalize());
            return ray.intersectObjects([this.fieldVisual,this.balls]).some(hit=>hit.object instanceof THREE.Mesh);
        }).length;
    }
    private pathPoints(id:string) {
        const line=this.arcs.get(id),at=line?.geometry.getAttribute('position');if(!line||!at)return [];
        line.updateWorldMatrix(true,false);
        return Array.from({length:at.count},(_,i)=>line.localToWorld(new THREE.Vector3().fromBufferAttribute(at,i)));
    }
    /** The camera as it will be once it stops gliding. */
    private get restingCamera() {
        if(!this.glide){this.camera.updateMatrixWorld();return this.camera;}
        const camera=this.camera.clone();camera.position.copy(this.glide.to);camera.lookAt(this.glide.toTarget);camera.updateMatrixWorld();
        return camera;
    }
    /** An outtake's dotted line, as points on the page. At rest means after the camera stops gliding. */
    pathOnPage(id:string,atRest=false):[number,number][] {
        const rect=this.renderer.domElement.getBoundingClientRect(),camera=atRest?this.restingCamera:this.camera;camera.updateMatrixWorld();
        return this.pathPoints(id).map(p=>p.project(camera)).filter(p=>p.z<1).map(p=>[rect.left+(p.x+1)*rect.width/2,rect.top+(1-p.y)*rect.height/2]);
    }
    /** Brings the robot into view if most of it is off screen. */
    reveal() {
        const robot=this.robotOnPage();if(!robot)return;
        const view=this.renderer.domElement.getBoundingClientRect(),x=robot.x+robot.w/2,y=robot.y+robot.h/2;
        if(!(x>view.left&&x<view.right&&y>view.top&&y<view.bottom))this.look(undefined,true);
    }
    /** The part of the page the robot, and any guides around it, covers after the camera stops gliding. */
    robotOnPage(withGuides=false) {
        if(!this.document||this.driver)return;
        const camera=this.restingCamera;
        const {length,width,height}=this.document.basics,rect=this.renderer.domElement.getBoundingClientRect(),corners:THREE.Vector3[]=[],signs=[-.5,.5];
        this.robot.updateWorldMatrix(true,true);
        for(const x of signs)for(const y of signs)for(const z of signs) {
            corners.push(this.robot.localToWorld(new THREE.Vector3(x*length,y*width,(z+.5)*height)));
            for(const mesh of this.meshes.values()){const base=mesh.userData.baseSize as Vec3;corners.push(mesh.localToWorld(new THREE.Vector3(x*base[0],y*base[1],z*base[2])));}
        }
        if(withGuides&&this.guides.children.length){const {min,max}=new THREE.Box3().setFromObject(this.guides);for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z])corners.push(new THREE.Vector3(x,y,z));}
        const box=new THREE.Box2().setFromPoints(corners.map(p=>p.project(camera)).filter(p=>p.z<1).map(p=>new THREE.Vector2(rect.left+(p.x+1)*rect.width/2,rect.top+(1-p.y)*rect.height/2)));
        return {x:box.min.x,y:box.min.y,w:box.max.x-box.min.x,h:box.max.y-box.min.y};
    }
    /** Where a subsystem, or one of its faces, appears on the page. */
    locate(id:string,face?:Face) {
        const mesh=this.meshes.get(id);if(!mesh||this.driver)return;
        this.camera.updateMatrixWorld();mesh.updateWorldMatrix(true,false);
        const base=mesh.userData.baseSize as Vec3,rect=this.renderer.domElement.getBoundingClientRect(),local=new THREE.Vector3(),normal=new THREE.Vector3(),axis=face?'XYZ'.indexOf(face[1]):0;
        if(face){normal.setComponent(axis,face[0]==='+'?1:-1);local.setComponent(axis,base[axis]/2*normal.getComponent(axis));}
        const world=mesh.localToWorld(local),distance=this.camera.position.distanceTo(world),p=world.clone().project(this.camera);
        if(p.z>1)return;
        const size=face?Math.min(...base.filter((_,i)=>i!==axis)):Math.hypot(...base),fov=THREE.MathUtils.degToRad(this.camera instanceof THREE.PerspectiveCamera?this.camera.fov:43);
        return {x:rect.left+(p.x+1)*rect.width/2,y:rect.top+(1-p.y)*rect.height/2,radius:Math.max(16,size/2/Math.tan(fov/2)/distance*rect.height/2),
            facing:!face||normal.transformDirection(mesh.matrixWorld).dot(this.camera.position.clone().sub(world))>0};
    }
    setTransformMode(mode: 'translate' | 'scale' | 'rotate') { this.transform.setMode(mode); this.refreshTransform(); }
    navigateKey(event: KeyboardEvent): boolean {
        if (!this.editing || this.driver) return false;
        const key = event.key.toLowerCase(), offset = this.camera.position.clone().sub(this.controls.target);
        if (key === 'z' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            offset.multiplyScalar(event.shiftKey ? 1 / 1.2 : 1.2).clampLength(this.controls.minDistance, this.controls.maxDistance);
        } else if (key.startsWith('arrow') && ['arrowleft','arrowright','arrowup','arrowdown'].includes(key)) {
            if ((event.ctrlKey || event.metaKey) && event.shiftKey) {
                const horizontal = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
                const vertical = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
                const delta = (key === 'arrowleft' || key === 'arrowright' ? horizontal : vertical).multiplyScalar(offset.length() * .08 * (key === 'arrowleft' || key === 'arrowdown' ? -1 : 1));
                this.controls.target.add(delta);
            } else {
                const q = new THREE.Quaternion().setFromUnitVectors(this.camera.up, new THREE.Vector3(0, 1, 0));
                const spherical = new THREE.Spherical().setFromVector3(offset.applyQuaternion(q));
                const angle = THREE.MathUtils.degToRad(event.ctrlKey || event.metaKey ? 5 : event.shiftKey ? 90 : 15);
                if (key === 'arrowleft' || key === 'arrowright') spherical.theta += key === 'arrowleft' ? angle : -angle;
                else spherical.phi = Math.max(.01, Math.min(Math.PI - .01, spherical.phi + (key === 'arrowup' ? -angle : angle)));
                offset.setFromSpherical(spherical).applyQuaternion(q.invert());
            }
        } else return false;
        this.orbitAnchor=this.glide=undefined;
        this.camera.position.copy(this.controls.target).add(offset);
        this.camera.lookAt(this.controls.target);
        this.controls.update();
        return true;
    }
    setEditing(on: boolean) { if(!on)this.orbitAnchor=undefined; this.editing = on; this.refreshTransform(); }
    private refreshTransform() { this.transform.enabled = this.editing && !this.drawing && !this.driver && !this.assigningAction; this.transform.getHelper().visible = this.transform.enabled && !!this.transform.object; }
    private aimDriver(factor: number) {
        if (!(this.camera instanceof THREE.PerspectiveCamera) || !this.document) return;
        const { x, y, z } = this.camera.position, extent = robotExtent(this.document.basics, this.frameGeometry ?? this.document.subsystems);
        const side = this.side;
        this.driverView = trackRobot(this.driverView, [x * side, y * side, z], [this.robot.position.x * side, this.robot.position.y * side], extent, this.camera.fov, this.camera.aspect, factor);
        const { yaw, pitch } = this.driverView;
        this.aim.set(x + side * Math.cos(pitch) * Math.cos(yaw), y + side * Math.cos(pitch) * Math.sin(yaw), z + Math.sin(pitch));
        this.camera.lookAt(this.aim);
    }
    setDriveView(on: boolean, station: DriverStation = 2) {
        if(on)this.orbitAnchor=this.glide=undefined;
        const entering = on && !this.driver;
        if (entering) {
            this.editCamera = { position: this.camera.position.clone(), target: this.controls.target.clone(), fov: this.camera instanceof THREE.PerspectiveCamera ? this.camera.fov : 43 };
        }
        if (!on && this.driver && this.editCamera) {
            this.camera.position.copy(this.editCamera.position);
            this.controls.target.copy(this.editCamera.target);
            if (this.camera instanceof THREE.PerspectiveCamera) {
                this.camera.fov = this.editCamera.fov;
                this.camera.updateProjectionMatrix();
            }
            this.camera.lookAt(this.controls.target);
        }
        // Integrated graphics need the headroom while driving; Edit keeps the sharper image.
        if (on !== this.driver) this.renderer.setPixelRatio(Math.min(devicePixelRatio, on ? 1 : 1.5));
        this.station = station;
        this.driver = on;
        this.drawGuides();
        this.placeEye();
        if (entering) {
            this.camera.position.copy(this.driverEye);
        }
        if (on && this.camera instanceof THREE.PerspectiveCamera) {
            this.camera.fov = 65;
            this.camera.updateProjectionMatrix();
        }
        if (entering) this.aimDriver(1);
        this.controls.enabled = !on && !this.drawing;
        this.refreshTransform();
        this.lastFrame = performance.now();
    }
    private animateSnapshot(now: number) {
        this.frames.advance(now);
        const frame = this.frames.current, previous = this.frames.previous;
        if (!frame || !previous) return;
        const alpha = this.frames.alpha;
        const live = this.livePose?.(now);
        this.robot.position.set(live?.x ?? previous.pose.x + (frame.pose.x - previous.pose.x) * alpha, live?.y ?? previous.pose.y + (frame.pose.y - previous.pose.y) * alpha, 0);
        this.robot.rotation.z = live?.yaw ?? blendYaw(previous.pose.yaw, frame.pose.yaw, alpha);
        if (frame.robots) this.others?.update(previous.robots ?? frame.robots, frame.robots, alpha);
        if(frame.subsystems) {
            this.frameGeometry=blendParts(previous.subsystems,frame.subsystems,alpha,this.document);
            for(const g of this.frameGeometry) {
                const mesh=this.meshes.get(g.id);if(!mesh)continue;
                mesh.position.set(...g.position);const base=mesh.userData.baseSize as Vec3;mesh.scale.set(g.size[0]/base[0],g.size[1]/base[1],g.size[2]/base[2]);mesh.rotation.set(g.roll,g.pitch,g.yaw,'ZYX');
                for(const [i,material] of (mesh.material as THREE.MeshStandardMaterial[]).entries()) {
                    const style=faceStyle(this.document!.surfaces,g.id,FACES[i],g.stateId);
                    material.color.setHex(colors[style]);
                    material.userData.striped.value=style==='both';
                    if(material.transparent===g.solid){material.transparent=!g.solid;material.needsUpdate=true;}material.opacity=g.solid?1:.8;
                }
            }
            this.previewArc();
        }
        this.updatePieces(frame.pieces, alpha);
    }
    private updatePieces(pieces:Snapshot['pieces'],alpha=1) {
        const season=seasonFor(this.document?.seasonId ?? 'practice-balls');
        for(const [type,existing] of this.pieceMeshes){const group=pieces.filter(p=>(p.type ?? season.pieceTypes[0].id)===type);let mesh=existing;
            if(group.length>mesh.instanceMatrix.count){mesh=new THREE.InstancedMesh(existing.geometry,existing.material,group.length*2);mesh.castShadow=true;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);this.balls.remove(existing);existing.dispose();this.balls.add(mesh);this.pieceMeshes.set(type,mesh);}mesh.count=group.length;
            group.slice(0,mesh.count).forEach((p,index)=>{const from=this.frames.previousPieces.get(p.id) ?? p;this.instanceTransform.position.set(...p.position.map((v,i)=>from.position[i]+(v-from.position[i])*alpha) as Vec3);this.fromRotation.set(...from.rotation);this.toRotation.set(...p.rotation);this.instanceTransform.quaternion.slerpQuaternions(this.fromRotation,this.toRotation,alpha);this.instanceTransform.updateMatrix();mesh.setMatrixAt(index,this.instanceTransform.matrix);});mesh.instanceMatrix.needsUpdate=true;
        }
    }
    private resize() {
        const w = this.host.clientWidth, h = this.host.clientHeight;
        if (!w || !h)
            return;
        this.renderer.setSize(w, h);
        if (this.camera instanceof THREE.PerspectiveCamera)
            this.camera.aspect = w / h;
        else {
            const scale = 7;
            this.camera.left = -scale * w / h;
            this.camera.right = scale * w / h;
            this.camera.top = scale;
            this.camera.bottom = -scale;
        }
        this.camera.updateProjectionMatrix();
    }
    view(type: string) {
        this.driver = type === 'driver';
        const target = this.robot.position.clone().add(new THREE.Vector3(.8, 0, .2));
        const old = this.controls;
        old.dispose();
        if (type === 'top' || type === 'front' || type === 'side') {
            this.camera = new THREE.OrthographicCamera(-8, 8, 6, -6, .05, 100);
            this.camera.position.copy(target).add(type === 'top' ? new THREE.Vector3(0, -.001, 14) : type === 'front' ? new THREE.Vector3(12, 0, .001) : new THREE.Vector3(0, -12, .001));
        }
        else {
            this.camera = new THREE.PerspectiveCamera(43, 1, .05, 100);
            this.camera.position.copy(target).add(new THREE.Vector3(-4.5, -5.5, 4.8));
        }
        this.camera.up.set(0, 0, 1);
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.orbitAnchor=undefined;
        this.configureOrbit();
        this.transform.camera = this.camera;
        this.controls.target.copy(target);
        this.controls.enableDamping = true;
        this.controls.maxPolarAngle = Math.PI / 2 - .01;
        this.controls.enabled = !this.drawing && !this.driver;
        this.camera.lookAt(target);
        this.resize();
    }
    frame() {
        this.orbitAnchor=undefined;
        const mesh = this.meshes.get(this.selected);
        const center = mesh ? mesh.getWorldPosition(new THREE.Vector3()) : this.robot.position.clone();
        this.controls.target.copy(center);
        this.camera.position.copy(center).add(new THREE.Vector3(-2, -2, 2));
        if (this.camera instanceof THREE.OrthographicCamera) {
            this.camera.zoom = 3;
            this.camera.updateProjectionMatrix();
        }
    }
    setDrawing(on: boolean) {
        this.drawing = on;
        this.controls.enabled = !on && !this.driver;
        this.refreshTransform();
        this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
        if (on)
            this.view('top');
    }
    private coords(e: PointerEvent | MouseEvent | DragEvent) { const r = this.renderer.domElement.getBoundingClientRect(); this.pointer.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); this.ray.setFromCamera(this.pointer, this.camera); }
    private ground(e: PointerEvent) { this.coords(e); const point = new THREE.Vector3(); return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -.275), point) ?? undefined; }
    private hit(e: PointerEvent | MouseEvent, face: boolean) {
        this.coords(e);
        const candidates=[...(this.fieldEditing?this.fieldMeshes:this.meshes).values()];
        for(const mesh of candidates)mesh.updateWorldMatrix(true,false);
        const hit = this.ray.intersectObjects(candidates, false)[0];
        if (hit) {
            const f = FACES[Math.floor((hit.faceIndex ?? 0) / 2)];
            this.onSelect(hit.object.userData.id, face ? f : undefined);
        }
    }
    private updateGhost(end: THREE.Vector3) {
        const start = this.drawStart!;
        if (!this.ghost)
            this.ghost = box(0, 0, .45, .1, .1, .35, 0xf1bb64, this.scene, .4);
        this.ghost.position.set((start.x + end.x) / 2, (start.y + end.y) / 2, .45);
        this.ghost.scale.set(Math.max(.1, Math.abs(end.x - start.x)) / .1, Math.max(.1, Math.abs(end.y - start.y)) / .1, 1);
    }
}
