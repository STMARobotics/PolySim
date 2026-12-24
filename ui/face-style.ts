import type {Face,Surface} from '../contracts/model';

export function faceStyle(actions:readonly Surface[],owner:string,face:Face,state?:string) {
    let intake=false,outtake=false;
    for(const a of actions){
        if(a.owner!==owner || (state&&a.stateId&&state!==a.stateId) || !a.faces.includes(face))continue;
        if(a.type==='intake')intake=true;
        else outtake=true;
    }
    return intake&&outtake?'both':intake?'intake':outtake?'outtake':'white';
}
