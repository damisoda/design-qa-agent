const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os')
const {launch,newContext}=require('../measure/browser'),{dqaDesignDom}=require('../design/extract'),{compareDesign,designDefects}=require('../design/compare'),{coverage}=require('../fix/comparison')
const {anchoredEdit,structuredEdit,applyRanges,svgColorEdits}=require('../fix/source-edit'),{applyEdits}=require('../fix/fix'),{groupTargets,prioritize}=require('../fix/app-plan')
const box=(x,y,w,h)=>({left:x,top:y,width:w,height:h,right:x+w,bottom:y+h})
const text=(id,content,x=10,y=10)=>({id,type:'TEXT',name:content,x,y,w:100,h:20,text:{content,fontSize:16,fontWeight:400,letterSpacing:0,color:{hex:'#909090'},fontFamily:'Expected'}})
test('browser wall clock stays fixed while timers run; actual content deletion remains a failure',async()=>{
 const b=await launch();try{const values=[];for(let i=0;i<2;i++){const c=await newContext(b,{origin:'http://127.0.0.1',width:375,height:812});const p=await c.newPage();await p.goto('data:text/html,<p id="clock"></p><button>Continue</button>');values.push(await p.evaluate(async()=>{const before=Date.now();await new Promise(r=>setTimeout(r,30));return [before,Date.now(),new Date().toISOString(),new Date(0).getTime(),typeof Date()]}));await c.close()}assert.deepEqual(values[0],values[1]);assert.equal(values[0][0],values[0][1]);assert.equal(values[0][3],0);
 const before={measurements:[{screen:'a',w:375,h:812,ok:true,content:['DIV||9:41','BUTTON||Continue']}]};const after=structuredClone(before);after.measurements[0].content.pop();assert.match(coverage(before,after)[0],/콘텐츠 1개/)
 }finally{await b.close()}
})
test('outlined semantic text measures fill, does not invent typography, raster label is not missing, hidden assets stay missing',async()=>{
 const b=await launch();try{const c=await newContext(b,{origin:'http://127.0.0.1',width:375,height:812}),p=await c.newPage();await p.goto('data:text/html,<div style="display:none"><svg aria-label="Hidden" width="100" height="20"><path d="M0 0 H100 V20 H0 Z"/></svg></div><svg aria-label="Outlined" width="100" height="20"><path d="M0 0 H100 V20 H0 Z" fill="black"/></svg><div aria-label="Logo"><img width="100" height="20" src="data:image/svg+xml,%3Csvg xmlns=\"http://www.w3.org/2000/svg\"/%3E"></div>');
 const dom=await p.evaluate(dqaDesignDom);const spec={frame:{width:375,height:812},nodes:[text('a','Outlined'),text('b','Hidden')]};const r=compareDesign(spec,dom);assert.ok(r.issues.some(i=>i.rule==='D2'&&i.design.id==='a'&&i.impl_value==='#000000'));assert.ok(!r.issues.some(i=>i.rule==='D3'&&i.design.id==='a'));assert.ok(r.issues.some(i=>i.rule==='M1'&&i.design.id==='b'));const ds=designDefects(r.issues,{screen:'a',w:375,h:812});assert.equal(ds.find(d=>d.rule==='D2').elements[0].representation,'outlined-text');await c.close()
 }finally{await b.close()}
})
test('covered template paint and vector corner radius are not compared with foreground; foreground mismatch still detected',()=>{
 const spec={frame:{width:375,height:812,fill:{hex:'#FFFFFF'}},nodes:[{id:'template',type:'FRAME',x:10,y:10,w:100,h:50,fill:{hex:'#007AFF'},children:[{id:'front',type:'VECTOR',x:10,y:10,w:100,h:50,fill:{hex:'#228855'}}]}]};const dom={texts:[],boxes:[{i:1,anc:[],label:'button',box:box(10,10,100,50),fill:'#228855',raw:{hex:'#228855',a:1},radius:10}]};let r=compareDesign(spec,dom);assert.equal(r.issues.length,0);assert.equal(r.unmeasured[0].node,'template');dom.boxes[0].fill='#FF0000';r=compareDesign(spec,dom);assert.ok(r.issues.some(i=>i.rule==='D2'&&i.design.id==='front'))
})
test('precomposited opaque background equals transparent design paint',()=>{
 const spec={frame:{width:375,height:812,fill:{hex:'#FFFFFF'}},nodes:[{id:'a',type:'FRAME',x:0,y:0,w:100,h:50,fill:{hex:'#000000',opacity:0.5}}]};const dom={texts:[],boxes:[{i:1,anc:[],label:'box',box:box(0,0,100,50),fill:'#808080',raw:{hex:'#808080',a:1},radius:0}]};assert.ok(!compareDesign(spec,dom).issues.some(i=>i.rule==='D2'));dom.boxes[0].fill='#333333';assert.ok(compareDesign(spec,dom).issues.some(i=>i.rule==='D2'))
})
test('nested vertical stretch uses immediate parent instead of viewport',()=>{
 const spec={frame:{width:375,height:812},nodes:[{id:'p',type:'FRAME',x:10,y:20,w:100,h:50,fill:{hex:'#FFFFFF'},children:[{id:'c',type:'FRAME',x:12,y:22,w:96,h:46,fill:{hex:'#CCCCCC'},constraints:{v:'STRETCH'}}]}]};const dom={texts:[],boxes:[{i:1,anc:[],label:'p',box:box(10,20,100,50),fill:'#FFFFFF',radius:0},{i:2,anc:[1],label:'c',box:box(12,22,96,46),fill:'#CCCCCC',radius:0}],rects:{1:[10,20,100,50],2:[12,22,96,46]},vh_used:812};const tall=structuredClone(dom);tall.vh_used=932;assert.ok(!compareDesign(spec,dom,null,{},tall).issues.some(i=>i.rule==='F1'));tall.rects[1][3]=170;assert.ok(compareDesign(spec,dom,null,{},tall).issues.some(i=>i.metric==='stretch_v_not_growing'))
})
function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dqa-ast-'));fs.mkdirSync(path.join(root,'src'));return {root,ctx:{srcRoot:root,srcDir:'src'},close:()=>fs.rmSync(root,{recursive:true,force:true})}}
test('duplicate lines need exact source position; stale ranges and invalid syntax are rejected',()=>{const f=fixture();try{const file='src/a.tsx',s='const a = 1;\nconst b = 1;\nexport const App=()=> <><Input\ncolor="red"\n/><Input\ncolor="red"\n/></>;';fs.writeFileSync(path.join(f.root,file),s);assert.throws(()=>anchoredEdit({file,find:'color="red"',replace:'color="blue"'},f.ctx),/중복/);const e=anchoredEdit({file,start:6,find:'color="red"',replace:'color="blue"'},f.ctx);assert.equal(applyRanges(s,[e]).match(/blue/g).length,1);assert.throws(()=>applyRanges(s+' ',[e]),/바뀌/);assert.throws(()=>anchoredEdit({file,find:'const a = 1;',replace:'return 1;'},f.ctx));assert.throws(()=>anchoredEdit({file:'../outside',find:'x',replace:'y'},f.ctx))}finally{f.close()}})
test('React Native style and JSX edits merge without shifting ranges or editing unrelated styles',()=>{const f=fixture();try{const file='src/a.tsx',s='const styles=StyleSheet.create({a:{color:"red"},b:{color:"red"}});\nconst App=()=> <Icon color="red"/>;';fs.writeFileSync(path.join(f.root,file),s);const es=[...structuredEdit({action:'rn_style',file,selector:'a',property:'color',value:'#909090'},f.ctx),...structuredEdit({action:'jsx_prop',file,selector:'Icon',property:'color',value:'#909090'},f.ctx)];const changed=applyEdits(f.root,es).get(file).after;assert.ok(changed.includes('b:{color:"red"}'));assert.equal(changed.match(/#909090/g).length,2);assert.throws(()=>structuredEdit({action:'rn_style',file,selector:'missing',property:'color',value:'blue'},f.ctx))}finally{f.close()}})
test('SVG repair derives shared props from actual import and currentColor mapping, skips multicolor assets',()=>{const f=fixture();try{fs.mkdirSync(path.join(f.root,'assets'));fs.writeFileSync(path.join(f.root,'.svgrrc'),JSON.stringify({replaceAttrValues:{'#909090':'currentColor'}}));fs.writeFileSync(path.join(f.root,'assets/a.svg'),'<svg><path fill="#909090"/></svg>');fs.writeFileSync(path.join(f.root,'assets/b.svg'),'<svg><path fill="#909090"/><path fill="#FF0000"/></svg>');const file='src/a.tsx';fs.writeFileSync(path.join(f.root,file),'import Label from "../assets/a.svg";import Art from "../assets/b.svg";const App=()=> <><Label/><Label/><Art/></>;');const d={kind:'design',rule:'D2',design:{values:[{prop:'color',design:'#909090'}]},elements:[{representation:'outlined-text',components:['SvgLabel']}],causes:{candidates:[{file}]}};const p=svgColorEdits(d,f.root);assert.equal(p[0].edits.length,2);const out=applyEdits(f.root,p[0].edits).get(file).after;assert.ok(out.includes('<Art/>'));const x={...d,id:'x',screen:'a'},y={...d,id:'y',screen:'b'};const groups=groupTargets([x,y],new Map([['x',p],['y',p]]),['a','b']);assert.equal(groups.length,1);assert.equal(groups[0].target_ids.length,2);const a={id:'contrast',rule:'A2',screen:'a'};assert.equal(prioritize([...groupTargets([a],new Map(),['a']),...groups],[a,x,y])[0].target_ids.length,2)}finally{f.close()}})

test('recipe geolocation grants only the local app origin and preserves application source',async()=>{
 const {configureContext}=require('../recipes/runner');const calls=[];const ctx={setGeolocation:async g=>calls.push(['geo',g]),grantPermissions:async(p,o)=>calls.push(['permissions',p,o])};
 await configureContext(ctx,{},'http://127.0.0.1:1234');assert.equal(calls.length,0);
 await assert.rejects(configureContext(ctx,{geolocation:{latitude:91,longitude:0}},'http://127.0.0.1:1234'),/invalid/);
 await configureContext(ctx,{geolocation:{latitude:37.6061,longitude:127.0106,accuracy:10}},'http://127.0.0.1:1234');assert.equal(calls[1][2].origin,'http://127.0.0.1:1234');assert.deepEqual(calls[1][1],['geolocation']);
});

test('combined edits retain identical insertions at distinct source ranges',()=>{
 const {uniqueEdits}=require('../fix/source-edit');const text='abcdef';const make=start=>({file:'src/a.tsx',find:'',replace:'X',range:{start,end:start,sha256:require('../fix/source-edit').hash(text)}});const edits=uniqueEdits([make(1),make(3),make(1)]);assert.equal(edits.length,2);assert.equal(applyRanges(text,edits),'aXbcXdef');
});

test('recipes can use the real browser clock for time-dependent interaction', async () => {
  const browser = await launch()
  try {
    const ctx = await newContext(browser, { origin: 'http://127.0.0.1', width: 375, height: 812, clock: 'real' })
    const page = await ctx.newPage()
    const elapsed = await page.evaluate(async () => {
      const before = Date.now()
      await new Promise(resolve => setTimeout(resolve, 45))
      return Date.now() - before
    })
    assert.ok(elapsed > 0)
  } finally { await browser.close() }
})
