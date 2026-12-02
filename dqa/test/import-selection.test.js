const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs'); const os = require('os'); const path = require('path')
const { createFigmaConnection } = require('../design/connection')
const { inspect } = require('../server/local-selection')

test('refresh exports original frame even if another frame is selected; same library name survives rename', () => {
  const c = createFigmaConnection(async () => {})
  const client = { client_id: 'original-client', file: 'Design', frames: [{ id:'2:99', name:'Other', w:375,h:812 }] }
  c.poll(client)
  const spec = { file:'Design', frame:{id:'2:23',name:'Discover'}, figma:{client_id:client.client_id,file_key:'File123'} }
  const r = c.refresh('original-library-entry', spec)
  const cmd = c.poll(client).command
  assert.deepEqual(cmd.frame_ids, ['2:23'])
  const body = { client_id:client.client_id, session_id:r.session.id, request_id:cmd.id }
  const renamed = {spec:{...spec,frame:{id:'2:23',name:'Renamed'}}}
  assert.equal(c.decorate(body,renamed).name, 'original-library-entry')
  assert.throws(() => c.decorate(body,{spec:{...spec,frame:{id:'2:99'}}}))
  assert.throws(() => c.decorate(body,{spec:{...spec,figma:{file_key:'Wrong'}}}))
  c.imported(body,[{name:'original-library-entry'}])
  assert.equal(c.snapshot().session.state,'ready')
  const next = c.refresh('original-library-entry',spec)
  assert.notEqual(next.session.request_id, r.session.request_id)
})

test('refresh refuses disconnected or different file instead of guessing by file name', () => {
  const c=createFigmaConnection(async()=>{})
  const spec={file:'Design',frame:{id:'2:23'},figma:{client_id:'original-client'}}
  c.poll({client_id:'new-client-123',file:'Design',frames:[]})
  assert.throws(()=>c.refresh('entry',spec),/연결이 끝났습니다/)
  c.poll({client_id:'original-client',file:'Different',frames:[]})
  assert.throws(()=>c.refresh('entry',spec),/연결이 끝났습니다/)
})

test('project inspection reads configured screens and respects forbidden paths without building', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dqa-selection-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.writeFileSync(path.join(dir,'index.html'),'<h1>Test</h1>')
  assert.deepEqual(inspect(dir,{}).screens.map(s=>s.path),['/'])
  fs.writeFileSync(path.join(dir,'.dqa.json'),JSON.stringify({recipes:['atelier/discover','atelier/exhibition']}))
  const result=inspect(dir,{})
  assert.deepEqual(result.screens.map(s=>s.id),['atelier/discover','atelier/exhibition'])
  assert.throws(()=>inspect(dir,{forbidden_paths:[dir]}),/금지 경로/)
  assert.throws(()=>inspect('relative',{}),/전체 경로/)
  assert.deepEqual(fs.readdirSync(dir).sort(),['.dqa.json','index.html'])
})


test('refresh timeout releases command and refuses a late export', () => {
  const c = createFigmaConnection(async()=>{})
  const client={client_id:'timeout-client',file:'Design',frames:[]}
  c.poll(client)
  const spec={file:'Design',frame:{id:'2:23'},figma:{client_id:client.client_id}}
  const request=c.refresh('entry',spec); const cmd=c.poll(client).command
  const now=Date.now; const time=now(); Date.now=()=>time+61000
  try {
    assert.equal(c.snapshot().session.state,'error')
    assert.throws(()=>c.decorate({client_id:client.client_id,session_id:request.session.id,request_id:cmd.id},{spec}),/応答|응답/)
    assert.equal(c.poll(client).command,null)
    assert.equal(c.refresh('entry',spec).session.state,'exporting')
  } finally { Date.now=now }
})


test('Figma app launch failure is not replaced by polling hints, and retry preserves imported bindings', async () => {
  const ui=require('../ui/figma')
  const st={figmaSelecting:true,figmaOpening:false,figmaError:'Figma 앱을 열지 못했습니다',designs:{'':'saved',screen:'saved'}}
  assert.equal(ui.connectionMessage(st,[],true),st.figmaError)
  assert.equal(ui.connectionMessage(st,[{frames:[{id:'1:2'}]}],true),st.figmaError)
  assert.match(ui.html(st,[{name:'saved',frame:'Saved'}]),/Saved/)
  const c=createFigmaConnection(async()=>{throw new Error('launch failed')})
  await assert.rejects(c.connect({}),/launch failed/)
  assert.equal(c.snapshot().session,null)
})
test('Figma connection distinguishes launch request, plugin connection and selected frame', () => {
  const ui=require('../ui/figma'); const st={figmaSelecting:true,figmaOpenRequested:true}
  assert.match(ui.connectionMessage(st,[],true),/아직 dqa 플러그인/)
  assert.match(ui.guide(st,[]),/플러그인 → 개발 → dqa 시안 내보내기/)
  assert.match(ui.connectionMessage(st,[{frames:[]}],true),/프레임을 선택/)
  assert.match(ui.connectionMessage(st,[{frames:[{id:'2:23'}]}],true),/아래 이름을 확인/)
  assert.equal(ui.connectionMessage({figmaSelecting:false},[],true),'')
})

test('project-wide refresh exports every mapped frame independent of selection and surfaces unmapped screens', () => {
  const connection = createFigmaConnection(async () => {})
  const first = { id: '5:1', name: 'Catalog', w: 375, h: 812 }
  const second = { id: '5:2', name: 'Checkout', w: 375, h: 812 }
  const extra = { id: '5:3', name: 'Settings', w: 375, h: 812 }
  const client = {
    client_id: 'new-client', file: 'Design', page: 'Store', page_id: '1:1',
    frames: [], page_frames: [first, second, extra], page_frame_count: 3
  }
  const specs = [first, second].map(frame => ({
    file: client.file, page: client.page, page_id: client.page_id, frame,
    figma: { client_id: 'previous-client', file_key: 'Sample123' }
  }))
  connection.poll(client)
  assert.throws(() => connection.refreshBatch(specs), /현재 페이지/)
  const request = connection.refreshBatch(specs, true)
  assert.deepEqual(request.scope, {
    connected_frames: 2, page_inventory_complete: true, unmapped: [{ id: extra.id, name: extra.name }]
  })
  const command = connection.poll(client).command
  assert.deepEqual(command.frame_ids, [first.id, second.id])
  assert.throws(() => connection.importSelection({ client_id: client.client_id, all: true }), /진행 중/)
  const body = { client_id: client.client_id, request_id: command.id, session_id: request.session.id }
  const items = specs.map(spec => ({ spec, png: 'AA==' }))
  assert.throws(() => connection.decorateItems(body, items.slice(0, 1)), /전체/)
  assert.throws(() => connection.decorateItems(body, [items[0], items[0]]), /전체/)
  assert.throws(() => connection.decorateItems(body, [items[0], { ...items[1], spec: { ...specs[1], page_id: '2:2' } }]), /페이지/)
  const decorated = connection.decorateItems(body, items)
  assert.ok(decorated.every(item => item.batch && item.name.startsWith('batch-')))
  assert.equal(new Set(decorated.map(item => item.name)).size, 2)
  connection.imported(body, decorated.map(item => ({ name: item.name, frame_id: item.spec.frame.id })))
  assert.equal(connection.snapshot().session.state, 'ready')
  assert.equal(connection.refreshBatch(specs).session.state, 'exporting')
})

test('whole-page registration works without a selected frame and preserves the plugin origin', () => {
  const connection = createFigmaConnection(async () => {})
  const frame = { id: '5:1', name: 'Catalog', w: 375, h: 812 }
  const client = { client_id: 'page-client', file: 'Design', page: 'Store', page_id: '1:1', frames: [], page_frames: [frame], page_frame_count: 1 }
  connection.poll(client)
  const { session } = connection.importSelection({ client_id: client.client_id, all: true })
  const command = connection.poll(client).command
  assert.deepEqual(command.frame_ids, [frame.id])
  const body = { client_id: client.client_id, session_id: session.id, request_id: command.id }
  const item = { png: 'AA==', spec: { frame, file: client.file, page_id: client.page_id } }
  const [saved] = connection.decorateItems(body, [item])
  assert.equal(saved.spec.figma.client_id, client.client_id)
  assert.equal(saved.batch, false)
})
