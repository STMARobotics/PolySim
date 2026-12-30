import type {Gear} from '../contracts/drivetrain';
/** A robot's best finished match: the score, who drove it and the gear they used. */
export interface HighScore {highScore?:number;highScoreBy?:string;highScoreGear?:Gear}
const known=new Map<string,HighScore>();
/** Remembers a score read from the server. A list can briefly lag behind a new one, so only a better score replaces it. */
export function noteHighScore(id:string,{highScore,highScoreBy,highScoreGear}:HighScore) {
    if(highScore&&highScore>(known.get(id)?.highScore??0))known.set(id,{highScore,highScoreBy,highScoreGear});
}
export const forgetHighScore=(id:string)=>known.delete(id);
export const highScoreOf=(id:string):HighScore=>known.get(id)??{};
