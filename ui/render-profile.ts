import type {PhysicsTiming} from '../simulation/protocol';

export class RenderProfile {
    physics?: PhysicsTiming;
    private output?: HTMLOutputElement;
    private start = performance.now();
    private frames: number[] = [];
    private renderTimes: number[] = [];
    constructor() {
        if (!new URLSearchParams(location.search).has('profile')) return;
        this.output = document.createElement('output');
        this.output.id = 'render-profile';
        this.output.style.cssText = 'position:fixed;left:14px;bottom:84px;z-index:10;padding:8px 10px;background:#091221e6;font:13px/1.5 monospace;color:#ffd135;white-space:pre;pointer-events:none';
        document.body.append(this.output);
    }
    frame(dt: number, renderMs: number, ratio: number, width: number, height: number) {
        if (!this.output) return;
        this.frames.push(dt * 1000);
        this.renderTimes.push(renderMs);
        const now = performance.now();
        if (now - this.start < 1000) return;
        const p95 = (a: number[]) => a.sort((a,b) => a-b)[Math.floor((a.length - 1) * .95)] ?? 0;
        const stats = { fps: +(this.frames.length * 1000 / (now - this.start)).toFixed(1), frameP95: +p95(this.frames).toFixed(1), renderP95: +p95(this.renderTimes).toFixed(1), frameMax: Math.round(Math.max(...this.frames)), ratio, width, height, physics: this.physics };
        this.output.textContent = Object.entries({ ...stats, physics: undefined, ...stats.physics }).filter(([, value]) => value !== undefined).map(([key, value]) => `${key.padEnd(10)} ${value}`).join('\n');
        this.frames = []; this.renderTimes = []; this.start = now;
    }
}
