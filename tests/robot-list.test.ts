import test from 'node:test';
import assert from 'node:assert/strict';
import {COLUMNS,nextSort,robotTable,sortRobots,type RobotRow,type Sort} from '../ui/robot-list';
const row=(id:string,rest:Partial<RobotRow>={}):RobotRow=>({id,revision:1,name:id,creator:'Sam',updated:'2026-12-01T10:00:00.000Z',subsystems:1,mine:false,...rest});
const rows=[
    row('robot 10',{creator:'bo',updated:'2026-12-03T10:00:00.000Z',subsystems:12,highScore:9,highScoreBy:'Bo',highScoreGear:'R3'}),
    row('Robot 2',{creator:'Al',updated:'2026-12-04T10:00:00.000Z',subsystems:3}),
    row('Arm',{creator:'Cy',updated:'2026-12-02T10:00:00.000Z',subsystems:4,highScore:120,highScoreBy:'Al',highScoreGear:'R1'}),
];
const order=(sort:Sort)=>sortRobots(rows,sort).map(r=>r.id);
test('robots sort by every column both ways, and those without a high score stay last',()=>{
    const expected:Record<string,[string[],string[]]>={
        name:[['Arm','Robot 2','robot 10'],['robot 10','Robot 2','Arm']],
        creator:[['Robot 2','robot 10','Arm'],['Arm','robot 10','Robot 2']],
        updated:[['Arm','robot 10','Robot 2'],['Robot 2','robot 10','Arm']],
        subsystems:[['Robot 2','Arm','robot 10'],['robot 10','Arm','Robot 2']],
        highScore:[['robot 10','Arm','Robot 2'],['Arm','robot 10','Robot 2']],
        highScoreGear:[['Arm','robot 10','Robot 2'],['robot 10','Arm','Robot 2']],
    };
    assert.deepEqual(COLUMNS.map(([key])=>key),Object.keys(expected));
    for(const [key] of COLUMNS) {
        assert.deepEqual(order({key,descending:false}),expected[key][0],key);
        assert.deepEqual(order({key,descending:true}),expected[key][1],key+' reversed');
    }
    assert.deepEqual(sortRobots([row('old'),row('new',{updated:'2026-12-09T10:00:00.000Z'})],{key:'creator',descending:true}).map(r=>r.id),['new','old'],'ties show the newest first');
});
test('a first click shows the highest score or newest robot, and a second one reverses it',()=>{
    const start:Sort={key:'updated',descending:true},score=nextSort(start,'highScore');
    assert.deepEqual(score,{key:'highScore',descending:true});assert.deepEqual(nextSort(score,'highScore'),{key:'highScore',descending:false});
    assert.deepEqual(nextSort(score,'name'),{key:'name',descending:false});
});
test('only the open robot shows its picture and buttons, and only the creator can edit or delete',()=>{
    const list=[row('a',{mine:true}),row('b',{name:'<b>'})],draw=(open:string)=>robotTable(list,{key:'name',descending:false},open,'PICTURE');
    assert.doesNotMatch(draw(''),/PICTURE|data-action="(edit|open|copy|delete-robot):/);
    const mine=draw('a');for(const action of ['edit','open','copy','delete-robot'])assert.ok(mine.includes(`data-action="${action}:a"`),action);
    assert.equal(mine.split('PICTURE').length,2);assert.doesNotMatch(mine,/data-action="open:b"/);
    const buttons=(rest:Partial<RobotRow>)=>robotTable([row('c',{mine:true,...rest})],{key:'name',descending:false},'c','').match(/data-action="[a-z-]+(?=:c")/g)!.map(s=>s.slice(13)).filter(s=>s!=='robot');
    assert.deepEqual(buttons({private:true}),['edit','open','post','rename','copy','delete-robot']);
    assert.deepEqual(buttons({posted:true}),['edit','open','copy','delete-robot'],'a posted robot keeps its name');
    assert.deepEqual(buttons({}),['edit','open','rename','copy','delete-robot'],'robots kept in this browser have nowhere to be posted');
    const other=draw('b');assert.match(other,/data-action="open:b"/);assert.match(other,/data-action="copy:b"/);assert.doesNotMatch(other,/data-action="(edit|delete-robot):b"/);assert.ok(other.includes('&lt;b&gt;'));
});
