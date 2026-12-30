import {drives} from '../contracts/drivetrain';
import {esc} from './graph-view';
import type {HighScore} from './high-scores';
export interface RobotRow extends HighScore {id:string;revision:number;name:string;creator:string;updated:string;subsystems:number;/** Only the creator can edit or delete. */mine:boolean;/** Saved but not posted. Robots kept in this browser are neither. */private?:boolean;/** A posted robot keeps its name. */posted?:boolean}
export const COLUMNS=[['name','Name'],['creator','Creator'],['updated','Updated'],['subsystems','Subsystems'],['highScore','High score'],['highScoreGear','High score gearing']] as const;
export type SortKey=typeof COLUMNS[number][0];
export interface Sort {key:SortKey;descending:boolean}
/** Clicking a column sorts by it: words from A, dates and numbers from the newest or highest. Clicking it again reverses it. */
export const nextSort=(sort:Sort,key:SortKey):Sort=>({key,descending:sort.key===key?!sort.descending:['updated','subsystems','highScore'].includes(key)});
/** Robots without a high score stay at the bottom either way. Equal rows show the newest first. */
export function sortRobots<T extends RobotRow>(rows:readonly T[],{key,descending}:Sort):T[] {
    return [...rows].sort((a,b)=>{
        const x=a[key],y=b[key],newest=b.updated.localeCompare(a.updated);
        if(x===undefined||y===undefined)return Number(x===undefined)-Number(y===undefined)||newest;
        const order=typeof x==='number'?x-Number(y):x.localeCompare(String(y),undefined,{numeric:true,sensitivity:'base'});
        return (descending?-order:order)||newest;
    });
}
const NONE='<span class="none">–</span>';
function robotRow(r:RobotRow,open:boolean,preview:string) {
    const id=esc(r.id),updated=new Date(r.updated),action=(name:string,text:string,cls:string)=>`<button data-action="${name}:${id}" class="${cls}">${text}</button>`;
    const cells=[
        `<button class="robot-name" aria-expanded="${open}"><i aria-hidden="true">${open?'▾':'▸'}</i>${esc(r.name)}</button>${r.private?'<span class="private-tag" title="Only you can see this robot">Private</span>':''}`,
        esc(r.creator),
        `<time datetime="${esc(r.updated)}" title="${esc(updated.toLocaleString())}">${esc(updated.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}))}</time>`,
        r.subsystems,
        r.highScore?`<strong>${r.highScore}</strong><small>${esc(r.highScoreBy??'')}</small>`:NONE,
        r.highScoreGear?`<span title="${drives[r.highScoreGear].reduction}:1">${r.highScoreGear}</span>`:NONE,
    ];
    return `<tr class="robot-line${open?' open':''}${r.private?' private':''}" data-action="robot:${id}">${cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`
        +(open?`<tr class="robot-details${r.private?' private':''}"><td colspan="${COLUMNS.length}"><div><div class="card-preview" data-preview="${id}">${preview}</div><div class="robot-actions">${r.mine?action('edit','Edit','secondary'):''}${action('open','Drive','primary')}${r.private?action('post','Post','primary post'):''}${r.mine&&!r.posted?action('rename','Rename','secondary'):''}${action('copy','Duplicate','secondary')}${r.mine?action('delete-robot','Delete','text-button card-delete'):''}</div></div></td></tr>`:'');
}
/** The robots as a file list. The open one also shows its picture and buttons. */
export function robotTable(rows:readonly RobotRow[],sort:Sort,open:string,preview:string) {
    const heads=COLUMNS.map(([key,label])=>`<th scope="col" aria-sort="${sort.key!==key?'none':sort.descending?'descending':'ascending'}"><button data-action="sort:${key}">${label}<i aria-hidden="true">${sort.key!==key?'':sort.descending?'▼':'▲'}</i></button></th>`).join('');
    return `<table class="robot-table"><thead><tr>${heads}</tr></thead><tbody>${sortRobots(rows,sort).map(r=>robotRow(r,r.id===open,preview)).join('')}</tbody></table>`;
}
