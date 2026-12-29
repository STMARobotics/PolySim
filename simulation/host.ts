import { RAPIER, Simulation } from './runtime';
import { DT, type RobotDocument } from '../contracts/model';
import type { Entrant } from '../contracts/match';
import type { Controls, InputFrame, PhysicsTiming, ToWorker, FromWorker } from './protocol';
// Falling behind slows the run down instead of building a backlog that later
// arrives as a burst. Every tick still runs, so replays stay deterministic.
const MAX_BACKLOG = .05;
const TIMING_WINDOW_MS = 5000;
export function createSimulationHost(send: (message: FromWorker) => void, tickBudgetMs = 24) {
    let disposed = false;
    let sentRecording = 0;
    let sim: Simulation | undefined, document: RobotDocument, replay: InputFrame[] | undefined;
    let running = false, endTick = 14400, controls: Controls = { x: 0, y: 0, turn: 0, held: [] }, entrants: Entrant[] | undefined, others: (Controls | undefined)[] = [], last = performance.now(), accumulator = 0, lastPublish = 0, slowUntil = 0;
    let windowStart = last, ticks = 0, tickTotal = 0, tickMax = 0, stallMax = 0, idleSince = last, timing: PhysicsTiming | undefined;
    const measure = (now: number) => {
        stallMax = Math.max(stallMax, now - idleSince);
        if (now - windowStart < TIMING_WINDOW_MS && timing) return;
        const round = (n: number) => Math.round(n * 10) / 10;
        timing = { thread: 'document' in globalThis ? 'page' : 'worker', tickMean: round(ticks ? tickTotal / ticks : 0), tickMax: round(tickMax), stallMax: round(stallMax), loose: sim?.bodies.size ?? 0 };
        if (now - windowStart < TIMING_WINDOW_MS) return;
        windowStart = now;
        ticks = tickTotal = tickMax = stallMax = 0;
    };
    const publish = () => {
        if (sim) {
            const snapshot = sim.snapshot(running, performance.now() < slowUntil, !running);
            snapshot.timing = timing;
            snapshot.recordingOffset = running ? sentRecording : 0;
            if (running) snapshot.recording = structuredClone(sim.recording.slice(sentRecording));
            sentRecording = sim.recording.length;
            send({type: 'snapshot', snapshot});
        }
    };
    let ready: Promise<void> | undefined;
    const handle = async (data: ToWorker) => {
        try {
            if (disposed) return;
            await (ready ??= RAPIER.init());
            if (disposed) return;
            if (data.type === 'init') {
                running = false;
                document = data.document;
                replay = data.replay;
                endTick = data.endTick ?? 14400;
                entrants = data.entrants;
                others = [];
                sim?.free();
                sim = undefined;
                sim = new Simulation(document, replay, entrants);
                sentRecording = 0;
                accumulator = 0;
                controls = { x: 0, y: 0, turn: 0, held: [] };
                send({ type: 'ready' });
                publish();
            }
            if (data.type === 'reset' && document) {
                running = false;
                others = [];
                sim?.free();
                sim = undefined;
                sim = new Simulation(document, replay, entrants);
                sentRecording = 0;
                accumulator = 0;
                publish();
            }
            if (data.type === 'play' && sim) {
                running = sim.tick < endTick;
                last = idleSince = windowStart = performance.now();
                ticks = tickTotal = tickMax = stallMax = 0;
                timing = undefined;
                accumulator = 0;
                publish();
            }
            if (data.type === 'pause') {
                running = false;
                controls = { x: 0, y: 0, turn: 0, held: [] };
                publish();
            }
            if (data.type === 'step' && sim && !running && sim.tick < endTick) {
                sim.step(controls);
                publish();
            }
            if (data.type === 'controls') {
                if (data.robot) others[data.robot] = data.controls;
                else controls = data.controls;
                const robot = sim?.robots[data.robot ?? 0];
                if (robot && data.seq !== undefined) { robot.ack = data.seq; robot.age = 0; }
            }
        }
        catch (e) {
            running = false;
            send({ type: 'error', message: e instanceof Error ? e.message : String(e) });
        }
    };
    const timer = setInterval(() => {
        const now = performance.now();
        if (running && sim) {
            measure(now);
            accumulator += (now - last) / 1000;
            if (accumulator > MAX_BACKLOG) {
                accumulator = MAX_BACKLOG;
                slowUntil = now + 500;
            }
            try {
                const deadline = now + tickBudgetMs;
                while (running && accumulator >= DT && performance.now() < deadline) {
                    const started = performance.now();
                    sim.step(controls, others);
                    const spent = performance.now() - started;
                    ticks++;
                    tickTotal += spent;
                    tickMax = Math.max(tickMax, spent);
                    accumulator -= DT;
                    if (sim.tick >= endTick)
                        running = false;
                }
            }
            catch (e) {
                running = false;
                send({ type: 'error', message: String(e) });
            }
            if (now - lastPublish > 14 || !running) {
                publish();
                lastPublish = now;
            }
            idleSince = performance.now();
        }
        last = now;
    }, 8);
    
    return { handle, dispose() { disposed = true; clearInterval(timer); running = false; sim?.free(); sim = undefined; } };
}
