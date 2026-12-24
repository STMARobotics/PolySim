// Kraken X60 with FOC, 4-inch wheels. Speeds use the manufacturer's rounded table.
export const drives = {
    R1: {reduction:7.03, fps:14.4},
    R2: {reduction:6.03, fps:16.8},
    R3: {reduction:5.27, fps:19.2},
};
export type Gear = keyof typeof drives;
export const gears=Object.keys(drives) as Gear[];
export function gearFor(reduction:number):Gear {
    return gears.reduce((best,g)=>Math.abs(drives[g].reduction-reduction)<Math.abs(drives[best].reduction-reduction)?g:best);
}
export function drivetrain(gear:Gear,length:number,width:number) {
    const {reduction,fps}=drives[gear];
    const loadedSpeed=fps*.3048;
    // Approximate torque scaling relative to the original 3 m/s² acceleration.
    return {wheelDiameter:.1016,motorRPM:5800,reduction,loadedSpeed,
        acceleration:3*reduction/drives.R1.reduction,
        angularSpeed:loadedSpeed/Math.max(.01,Math.hypot(length,width)/2)};
}
