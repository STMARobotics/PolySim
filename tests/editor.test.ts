import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBinding, bindingLabel } from '../contracts/bindings';
import { nextNodePosition, placeNodes, fillBounds, inventoryFraction, resizedDimensions } from '../ui/editor-model';
import { sampleRobot } from '../seasons/practice';
import { validate } from '../contracts/model';
import { GraphEngine } from '../simulation/graph';
test('special keys normalize for imported bindings, event keys, labels and physical codes', () => {
    for (const [input, expected] of [[' ', 'space'], ['Space', 'space'], ['Spacebar', 'space'], ['Shift', 'shift'], ['ShiftLeft', 'shift'], ['Enter', 'enter'], ['NumpadEnter', 'enter'], ['Control', 'control'], ['Ctrl', 'control'], ['ArrowUp', 'arrowup'], ['KeyW', 'w'], ['Digit2', '2'], [';', ';'], ['F12', 'f12']])
        assert.equal(normalizeBinding(input), expected);
    assert.equal(normalizeBinding('Shift+Enter'), undefined);
    assert.equal(bindingLabel(' '), 'Space');
    assert.equal(bindingLabel('ShiftLeft'), 'Shift');
});
test('space, shift and enter bindings validate and drive timed Hold/Press transfers', () => {
    for (const [key, eventKey] of [['Space', 'space'], ['Shift', 'shift'], ['Enter', 'enter']]) {
        const d = sampleRobot();
        d.edges[0].key = key;
        d.edges[1].key = key;
        assert.equal(validate(d).filter(i => i.level === 'error').length, 0);
        const graph = new GraphEngine(d);
        graph.capture('piece', 'intake', 0);
        graph.tick(1, new Set([eventKey]), new Set([eventKey]));
        assert.equal(graph.tokens.get('piece')?.flight?.edge, 'store');
    }
    const d = sampleRobot();
    d.edges[1].key = 'Enter';
    d.edges[1].trigger = 'press';
    const graph = new GraphEngine(d);
    graph.capture('piece', 'intake', 0);
    graph.tick(1, new Set(['enter']), new Set());
    assert.equal(graph.tokens.get('piece')?.flight, undefined);
    graph.tick(2, new Set(['enter']), new Set(['enter']));
    assert.equal(graph.tokens.get('piece')?.flight?.edge, 'store');
});
test('new graph modules never overlap existing nodes, including prior staggered additions', () => {
    const d = sampleRobot();
    for (let i = 0; i < 45; i++) {
        const p = nextNodePosition(d);
        for (const existing of Object.values(d.layout))
            assert.ok(Math.abs(p[0] - existing[0]) >= 202 || Math.abs(p[1] - existing[1]) >= 104);
        d.layout['new-' + i] = p;
    }
});
test('new cards start with intakes on the left, subsystems in the middle and outtakes on the right', () => {
    const robot=(x:Record<string,number>={})=>{
        const d=sampleRobot(),[sub]=d.subsystems,[action]=d.surfaces;
        d.edges=[];d.layout=Object.fromEntries(Object.entries(x).map(([id,at])=>[id,[at,96]]));
        d.subsystems=['a','b','c'].map(id=>({...sub,id}));
        // Outtakes come first, so the order they were added in cannot be what decides.
        d.surfaces=(['outtake','outtake','intake','intake'] as const).map((type,i)=>({...action,id:type+i%2,type,owner:'a'}));
        placeNodes(d);return d.layout;
    };
    assert.deepEqual(robot(),{a:[408,96],b:[720,96],c:[1032,96],outtake0:[1344,120],outtake1:[1344,408],intake0:[48,120],intake1:[48,408]});
    const crowded=sampleRobot();
    for(let i=0;i<150;i++)crowded.surfaces.push({...crowded.surfaces[i%2],id:'extra'+i});
    placeNodes(crowded);
    const spots=Object.values(crowded.layout);
    assert.equal(new Set(spots.map(String)).size,155);assert.ok(spots.flat().every(n=>Math.abs(n)<9999));
    const moved=robot({a:48,b:1200});
    assert.deepEqual([moved.a,moved.b],[[48,96],[1200,96]],'cards that already have a place stay there');
    assert.equal(moved.intake0[0],-312);
    assert.equal(moved.outtake0[0],1512);
    assert.deepEqual(robot({a:408,b:720,outtake0:1032}).c,[408,384],'a new subsystem stays left of the outtakes');
});
test('inventory shading fills upward by occupancy including empty, full and clamped bounds', () => {
    assert.equal(inventoryFraction(1, 3), 1 / 3);
    assert.deepEqual(fillBounds(.9, 1, 3), [-.45, -.15000000000000002]);
    assert.deepEqual(fillBounds(.6, 0, 3), [-.3, -.3]);
    assert.deepEqual(fillBounds(.6, 3, 3), [-.3, .3]);
    assert.equal(inventoryFraction(10, 3), 1);
    assert.equal(inventoryFraction(-1, 3), 0);
});
test('3D scale converts to editable dimensions while respecting valid size bounds', () => {
    assert.deepEqual(resizedDimensions([.3, .4, .5], [2, 1, .5]), [.5969, .3937, .254]);
    assert.deepEqual(resizedDimensions([.3, .4, .5], [-1, 100, 0]), [.0127, 2.9972, .0127]);
});
