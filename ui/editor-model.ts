import {snapSize,snapMetres,HALF_INCH} from '../contracts/inch-grid';
import type { RobotDocument, Vec3 } from '../contracts/model';
import { actionDrop, nodePosition } from './graph-model';
export const NODE_WIDTH = 192, NODE_HEIGHT = 144;
/** Where a new card goes in Travel Path: intakes on the left, subsystems in the middle, outtakes on the right. */
export function nextNodePosition(document:RobotDocument,role:'intake'|'subsystem'|'outtake'='subsystem'):[number,number] {
    const placed=(nodes:{id:string}[])=>nodes.filter(n=>document.layout[n.id]).map(n=>nodePosition(document,n.id)[0]);
    // Cards that have been moved can reach past the usual columns, so the sides stay outside them.
    const middle=placed(document.subsystems),left=Math.min(...middle),right=Math.max(720,...middle),outtakes=Math.min(...placed(document.surfaces.filter(s=>s.type==='outtake')));
    // A third subsystem continues the row until outtakes take that column. Columns leave room for a label between cards.
    const columns=role==='intake'?[left<264?left-360:48]:role==='outtake'?[right+312]:outtakes<1344?[408,720]:[408,720,1032];
    // Action cards are shorter, so they start lower to line their ports up with a subsystem's.
    const top=96+(role==='subsystem'?0:actionDrop(document));
    const occupied=Object.values(document.layout);
    // Positions have a limit, so a very long column carries on in another one further out.
    const outward=role==='intake'?-264:role==='outtake'?264:columns.length*312;
    for(let i=0;;i++)for(const column of columns) {
        const x=column+Math.floor(i/32)*outward,y=top+i%32*288;
        if(occupied.every(([ox,oy])=>Math.abs(x-ox)>=NODE_WIDTH+28||Math.abs(y-oy)>=NODE_HEIGHT+28))return [x,y];
    }
}
/** Gives every card that has no place in Travel Path yet a default one. */
export function placeNodes(document:RobotDocument) {
    for(const node of document.subsystems)document.layout[node.id]??=nextNodePosition(document);
    for(const node of document.surfaces)document.layout[node.id]??=nextNodePosition(document,node.type);
}
export function inventoryFraction(owned: number, capacity: number): number {
    return capacity > 0 ? Math.max(0, Math.min(1, owned / capacity)) : 0;
}
export function fillBounds(height: number, owned: number, capacity: number): [
    number,
    number
] {
    return [-height / 2, -height / 2 + height * inventoryFraction(owned, capacity)];
}
export function resizedDimensions(size: Vec3, scale: Vec3,max=3): Vec3 {
    return size.map((n,i)=>snapMetres(n*scale[i],HALF_INCH,max)) as Vec3;
}
