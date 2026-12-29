export interface Box {left:number;top:number;right:number;bottom:number}
export interface Area {x:number;y:number;w:number;h:number}
/** The largest free part of a view when a panel covers its bottom-right corner, for content of this width and height. */
export function openArea(view:Box,panel:Box|undefined,shape:readonly [number,number]) {
    const width=view.right-view.left,height=view.bottom-view.top;
    const left=panel?Math.max(0,Math.min(width,panel.left-view.left)):width,above=panel?Math.max(0,Math.min(height,panel.top-view.top)):height;
    if(!panel||panel.right<=view.left||panel.bottom<=view.top||left===width||above===height)return {width,height};
    const scale=(w:number,h:number)=>Math.min(w/shape[0],h/shape[1]);
    return scale(left,height)>=scale(width,above)?{width:left,height}:{width,height:above};
}
export interface Obstacle extends Area {/** How bad it is to cover, where 1 trades a 10 px square for 1 px of distance. */weight:number}
const GAP=10;
/** How far a panel is from its subject, plus what it covers. */
export function panelCost({x,y,w,h}:Area,near:Area,obstacles:readonly Obstacle[]) {
    const apart=(a:number,b:number,size:number,other:number)=>Math.max(0,b-a-size,a-b-other);
    const offset=(a:number,b:number,size:number,other:number)=>Math.abs(a+size/2-b-other/2);
    let cost=Math.hypot(apart(x,near.x,w,near.w),apart(y,near.y,h,near.h))+.1*(offset(x,near.x,w,near.w)+offset(y,near.y,h,near.h));
    for(const o of obstacles) {
        const across=Math.min(x+w,o.x+o.w+GAP)-Math.max(x,o.x-GAP),down=Math.min(y+h,o.y+o.h+GAP)-Math.max(y,o.y-GAP);
        if(across>0&&down>0)cost+=across*down*o.weight/100;
    }
    return cost;
}
/** The best place in a room for a panel: close to its subject, without covering anything that matters. */
export function placePanel({w,h}:{w:number;h:number},room:Area,near:Area,obstacles:readonly Obstacle[]):Area {
    // The best place always touches the subject, an obstacle or the edge of the room.
    const along=(start:number,size:number,panel:number,axis:'x'|'y',span:'w'|'h')=>{
        const all=[near,...obstacles].flatMap(o=>[o[axis]-GAP-panel,o[axis]+o[span]+GAP]).concat(near[axis]+(near[span]-panel)/2,start,start+size-panel);
        return [...new Set(all.map(n=>Math.round(Math.max(start,Math.min(start+size-panel,n)))))];
    };
    const ys=along(room.y,room.h,h,'y','h');let best={x:room.x,y:room.y,w,h},least=Infinity;
    for(const x of along(room.x,room.w,w,'x','w'))for(const y of ys) {
        const area={x,y,w,h},cost=panelCost(area,near,obstacles);
        if(cost<least){least=cost;best=area;}
    }
    return best;
}
