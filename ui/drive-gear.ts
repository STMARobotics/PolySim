import {drivetrain,gearFor,type Gear} from '../contracts/drivetrain';
import type {RobotDocument} from '../contracts/model';
/** Gear ratios picked in Drive. They change only the copy that drives, never the robot itself. */
export class DriveGears {
    private picks=new Map<string,{gear:Gear;own:Gear}>();
    set(robot:RobotDocument,gear:Gear) {this.picks.set(robot.id,{gear,own:gearFor(robot.basics.reduction)});}
    /** The pick for this robot, or the robot's own gear. Changing the robot's own gear in Edit drops the pick. */
    for(robot:RobotDocument):Gear {
        const own=gearFor(robot.basics.reduction),pick=this.picks.get(robot.id);
        return pick?.own===own?pick.gear:own;
    }
    /** The robot to drive. */
    apply(robot:RobotDocument):RobotDocument {
        const gear=this.for(robot),b=robot.basics;
        return gear===gearFor(b.reduction)?robot:{...robot,basics:{...b,...drivetrain(gear,b.length,b.width)}};
    }
}
