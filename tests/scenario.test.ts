import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { asText, branches, ensureList, exportZip, findReference, gotoLinks, importZip, makeFile, map, normalizePath, parseValue, stepList, validateWorkspace } from '../app/utils/scenario'
import { activityConfigurationIssues, httpPathParameters } from '../app/utils/activity-configuration'
import { activityFormFor, mailTemplatePath, newMailTemplate } from '../app/utils/activity-forms'
import { httpEndpointOptions } from '../app/utils/connections'
import { previewRemap } from '../app/utils/remap'
import { schemaFields } from '../app/utils/schema'

const fixture = (path: string) => makeFile(path,readFileSync(resolve('tests/fixtures/policy',path),'utf8'))
const policy = () => ['create-policy.yaml','payment-policy.yaml','print-policy.yaml'].map(fixture)

test('ZIP сохраняет все исходные документы и относительные ссылки', () => {
  const initial = policy()
  const loaded = importZip(exportZip(initial))
  for (const file of initial) assert.equal(asText(loaded.find(entry => entry.path === file.path)!),asText(file))
  assert.deepEqual(validateWorkspace(loaded),[])
  const root = loaded.find(entry => entry.path === 'create-policy.yaml')!
  const payment = map(map(root.yaml?.workflows).PaymentPolicyWorkflow)
  assert.equal(findReference(loaded,root.path,payment.scenario)?.path,'payment-policy.yaml')
})

test('добавление Activity в parallel выдаёт activities и сохраняет остальные ветки', () => {
  const [create] = policy()
  assert.ok(create?.yaml)
  const root = map(create.yaml.pipeline)
  const condition = stepList(root,'steps').find(step => step.type === 'conditional')!
  const received = branches(condition).find(route => route.label === 'received')!
  const parallel = stepList(received.data,'steps')[0]!
  ensureList(parallel,'activities').push({activity:'HttpRequest',output:'response',config:{method:'GET',url:'/demo'}})
  create.dirty = true
  const edited = makeFile(create.path,asText(create))
  const reloaded = stepList(map(edited.yaml?.pipeline),'steps')
  const resulting = branches(reloaded[2]!)
  const group = stepList(resulting[0]!.data,'steps')[0]!
  assert.equal(stepList(group,'activities').length,4)
  assert.deepEqual(stepList(group,'activities').at(-1),{activity:'HttpRequest',output:'response',config:{method:'GET',url:'/demo'}})
  assert.deepEqual(resulting.slice(1).map(item => item.label),['rejected','cancelled','timeout','default'])
  assert.deepEqual(edited.yaml?.context,create.yaml.context)
})

test('валидатор явно сообщает об отсутствующем подпроцессе', () => {
  const files = policy().filter(file => file.path !== 'payment-policy.yaml')
  assert.match(validateWorkspace(files).join('\n'),/payment_policy_workflow.*добавьте YAML подпроцесса/)
})

test('неоднозначные ключи, циклический YAML и выход за пределы комплекта отклоняются', () => {
  assert.throws(() => parseValue('kind: one\nkind: two\n'))
  assert.throws(() => parseValue('items: &cycle [*cycle]'))
  assert.throws(() => normalizePath('../payment-policy.yaml'))
  assert.equal(findReference(policy(),'create-policy.yaml','../payment-policy.yaml'),undefined)
})

test('предпросмотр fields преобразует значение, проверяет схемы и оборачивает результат', () => {
  const definition = {
    'source-schema':'DraftResponse@1','target-schema':'PaymentAmount@1','result-key':'payment',
    fields:{'/amount':{from:'/document/insuranceContract/totalPremiumAmount',as:'number',required:true}},
  }
  const schemas = {
    ...fixture('java-schemas.yaml').yaml,
    'PaymentAmount@1':{type:'object',required:['amount'],properties:{amount:{type:'number'}}},
  }
  assert.equal(JSON.stringify(previewRemap(definition,schemas,{document:{insuranceContract:{totalPremiumAmount:'7456.6'}}})),
    '{"payment":{"amount":7456.6}}')
  assert.throws(() => previewRemap(definition,schemas,{document:{insuranceContract:{totalPremiumAmount:[]}}}),/DraftResponse@1/)
  assert.throws(() => previewRemap(definition,schemas,{document:{insuranceContract:{totalPremiumAmount:'unknown'}}}),/Ожидалось число/)
})

test('goto связывает ветки с именованными верхнеуровневыми шагами и переживает ZIP', () => {
  const lifecycle = makeFile('lifecycle.yaml',`
pipeline:
  name: Lifecycle
  steps:
    - {name: await_signal, type: wait, signals: [payment]}
    - name: route
      type: conditional
      condition: on_wait_result
      wait_name: await_signal
      branches:
        - {case: payment, goto: await_signal}
      default:
        steps:
          - name: nested
            type: conditional
            default: {return_to: route}
`)
  const [loaded] = importZip(exportZip([lifecycle]))
  const steps = stepList(map(loaded?.yaml?.pipeline),'steps')
  assert.deepEqual(gotoLinks(steps).map(link => [link.from.name,link.label,link.name]),[
    ['route','payment','await_signal'],['route','default / nested / default','route'],
  ])
  assert.deepEqual(validateWorkspace([lifecycle]),[])
  branches(steps[1]!)[0]!.data.goto = 'absent'
  assert.match(validateWorkspace([loaded!]).join(' '),/переход ведёт к отсутствующему шагу absent/)
})

test('представление контракта показывает массивы, обязательные поля и локальные ссылки', () => {
  const schemas = fixture('java-schemas.yaml').yaml
  const context = schemaFields(schemas?.['PartyProjectionContext@1'])
  assert.ok(context.some(field => field.path === '/data/projection/OWNER/targetId' && field.type === 'string | null'))
  const requests = schemaFields(schemas?.['PartyProjectionRequests@1'])
  assert.ok(requests.some(field => field.path === '/*/targetId' && field.presence === 'Обяз.'))
  const results = schemaFields(schemas?.['ResolvedPartyProjections@1'])
  assert.ok(results.some(field => field.path === '/*/person' && field.type === 'object'))
})

test('отдельный goto и вложенные шаги итератора сохраняются без изменения DSL', () => {
  const iterator = fixture('resolve-policy-parties.yaml')
  const steps = stepList(map(iterator.yaml?.pipeline),'steps')
  assert.equal(steps[2]?.type,'iterator')
  assert.equal(stepList(steps[2]!,'steps')[0]?.activity,'GetPartyProfile')
  steps.splice(1,0,{name:'jump',type:'goto',target:'prepare_party_requests'})
  iterator.dirty = true
  const [loaded] = importZip(exportZip([iterator]))
  const roundtrip = stepList(map(loaded?.yaml?.pipeline),'steps')
  assert.deepEqual(validateWorkspace([loaded!]),[])
  assert.equal(gotoLinks(roundtrip)[0]?.name,'prepare_party_requests')
  stepList(roundtrip[3]!,'steps').push({type:'goto',target:'jump'})
  assert.match(validateWorkspace([loaded!]).join(' '),/переход из тела итератора недоступен/)
})

test('настройки HTTP сопоставляются с ключами URL, а почта требует подключение', () => {
  const operation = {kind:'http',url:'/api/projections/{id}','path-params':{policy_id:'ctx.policy_id'}}
  assert.deepEqual(httpPathParameters('/{id}/{other}/{id}'),['id','other'])
  assert.match(activityConfigurationIssues(operation).join(' '),/path-params.id/)
  assert.deepEqual(activityConfigurationIssues({...operation,'path-params':{id:'ctx.policy_id'}}),[])
  assert.match(activityConfigurationIssues({kind:'mail'}).join(' '),/почтовое подключение/)
  assert.deepEqual(activityConfigurationIssues({kind:'mail',connection:'mail','message-transform':'mail.jslt'}),[])
})

test('конфигурация выбирается по типу Activity и шаблон Mail сохраняется в комплекте', () => {
  assert.equal(activityFormFor('mail')?.firstTab,'request')
  assert.equal(activityFormFor('grpc')?.execution?.[0]?.input,'integer')
  assert.ok(activityFormFor('kafka.publish')?.request?.some(field => field.key === 'key'))
  assert.ok(!activityFormFor('nats.publish')?.request?.some(field => field.key === 'key'))
  const template = newMailTemplate([], 'SendEmailNotification@1')
  const next = newMailTemplate([template], 'SendEmailNotification@1')
  assert.notEqual(next.path,template.path)
  assert.equal(mailTemplatePath('./'+template.path),template.path)
  assert.throws(() => mailTemplatePath('../mail.jslt'))
  assert.throws(() => mailTemplatePath('mail.yaml'))
  const archive = importZip(exportZip([template]))
  assert.deepEqual(JSON.parse(asText(archive[0]!)), {subject:'',text:'',attachments:[]})
})

test('HTTP endpoints отображаются по методу и пути, а не по алиасу записи', () => {
  const endpoints = httpEndpointOptions([
    {name:'alias-A',settings:{method:'GET',url:'/policy/{id}'}},
    {name:'alias-B',settings:{method:'GET',url:'/policy/{id}'}},
    {name:'alias-C',settings:{method:'POST',url:'/policy/{id}'}},
  ])
  assert.deepEqual(endpoints.map(item => item.label),['GET /policy/{id}','POST /policy/{id}'])
})
