<script setup lang="ts">
import { activityConfigurationIssues, httpPathParameters, missingHttpPathParameters } from '../utils/activity-configuration'
import { contractIssues, type ActivityContracts } from '../utils/activity-contracts'
import { activityFormFor } from '../utils/activity-forms'
import { Braces, Mail, ChevronRight, Clock3, CornerUpRight, GitBranch, Layers2, Plus, Repeat2, Save, Trash2, Workflow, X } from '@lucide/vue'
import { branches, branchTarget, ensureList, labelStep, list, map, own, stepType, str, yamlText, type Step, type YamlMap } from '../utils/scenario'
import type { JsonSchema } from '../utils/openapi'
import { httpEndpointOptions, httpMethods, serviceTypeFor, serviceTypes, type Connection } from '../utils/connections'

const props = defineProps<{
  open: boolean
  selectionId: string
  saving: boolean
  saveStatus?: {message:string;error?:boolean}
  previousOutputs: {key:string;path:string;step:string;schema?:string}[]
  step?: Step
  owner?: Step
  operation?: { version: string; data: YamlMap }
  schemas: YamlMap
  connections: Connection[]
  insideIterator: boolean
  gotoTargets: {name:string;label:string}[]
  workflowOptions: {name:string;queue:string;path:string}[]
  activityOptions: string[]
  activitySettings: YamlMap
  activityContracts: ActivityContracts | null
  scriptFor: (path: string) => string | undefined
}>()
const emit = defineEmits<{
  close: []
  save: []
  catalog: [connection?: string]
  mailTemplate: [change: {path: string; content?: string}]
  contract: [field: 'request-schema' | 'response-schema', hint:string, schema:JsonSchema]
  field: [key:string,value:unknown]
  workflow: [name:string]
  queue: [name:string]
  setting: [key:string,value:unknown]
  operationField: [key:string,value:unknown]
  member: [member:Step,owner:Step]
  branch: [step:Step,branch:Step,label:string]
  openChild: [step:Step]
  gotoStep: [name:string]
  openIterator: [step:Step]
  remove: []
  change: []
}>()

type Tab = 'transport' | 'step' | 'call' | 'request' | 'response' | 'transform' | 'iteration' | 'execution' | 'yaml'
const tab = ref<Tab>('step')
const tabPrefix = useId()
const windowPanel = ref<{focus: () => void; scrollToTop: () => void; hasInvalidInput: () => boolean}>()
const script = ref<HTMLDialogElement>()
const rules = ref<HTMLDialogElement>()
const type = computed(() => props.owner ? 'sequential' : props.step ? stepType(props.step) : '')
const op = computed(() => props.operation?.data)
const kind = computed(() => str(op.value?.kind))
const activityForm = computed(() => activityFormFor(kind.value))
const configurationIssues = computed(() => op.value ? contractIssues(props.activityContracts, op.value) : [])
const ioContract = computed(() => props.activityContracts?.operations[kind.value])
const declaredRequestSchema = computed(() => str(op.value?.[ioContract.value?.request_schema_field ?? '']))
const declaredResponseSchema = computed(() => str(op.value?.[ioContract.value?.response_schema_field ?? '']))
const contractIssueTabs: Record<string,Tab> = {
  transport:'transport', account:'transport', connection:'call', message:'request',
  'message-transform':'request', 'source-schema':'transform', 'target-schema':'transform',
  fields:'transform', 'transform-file':'transform', 'request-schema':'request', 'response-schema':'response',
  headers:'request', 'path-params':'request', 'response-file':'response',
}
function editConfigurationIssue(path: string) {
  const panel = contractIssueTabs[path.split('/')[1] ?? '']
  if (panel && tabs.value.some(item => item.id === panel)) tab.value = panel
  else if (kind.value === 'mail') tab.value = 'transport'
}
const executesActivity = computed(() => type.value === 'sequential' ||
  type.value === 'conditional' && Boolean(str(props.step?.activity)))
const routes = computed(() => props.step ? branches(props.step) : [])
const title = computed(() => props.step ? labelStep(props.step) : '')
const description = computed(() => {
  if (kind.value === 'http') return iteration.value ? 'Итерация HTTP' : 'HTTP Activity'
  if (activityForm.value) return activityForm.value.label
  const labels: Record<string,string> = {sequential:'Activity',subflow:'Подпроцесс',parallel:'Параллельный блок',conditional:'Условие',wait:'Ожидание сигнала',iterator:'Итератор',goto:'Переход goto'}
  return labels[type.value] ?? type.value
})
const queue = computed(() => props.workflowOptions.find(item => item.name === props.step?.workflow)?.queue ?? '')
const schemasList = computed(() => Object.keys(props.schemas).sort())
const waitSignals = computed(() => Array.isArray(props.step?.signals) ? props.step?.signals.join(', ') : '')
const scriptPath = computed(() => str(op.value?.['transform-file']))
const viewedScript = ref('')
const scriptBody = computed(() => viewedScript.value ? props.scriptFor(viewedScript.value) : '')
const iteration = computed(() => op.value?.items !== undefined || Boolean(op.value?.['items-transform']))
const targetBinding = computed(() => {
  const key = str(op.value?.['result-key'])
  return key ? 'Activity → '+key : 'Activity → JSON'
})
const connectionType = computed(() => serviceTypeFor(kind.value))
const availableConnections = computed(() => props.connections.filter(item => item.type === connectionType.value))
const currentConnection = computed(() => availableConnections.value.find(item => item.name === op.value?.connection))
const requiredPathParameters = computed(() => httpPathParameters(sourceFor('url')))
const missingPathParameters = computed(() => missingHttpPathParameters(sourceFor('url'), sourceFor('path-params')))
const callIssues = computed(() => kind.value === 'mail' && op.value ? activityConfigurationIssues(op.value) : [])
const catalogMethods = computed(() => currentConnection.value?.methods ?? [])
const endpoints = computed(() => httpEndpointOptions(catalogMethods.value))
const endpoint = computed(() => endpoints.value.find(item => item.label ===
  str(sourceFor('method'),'GET').toUpperCase()+' '+str(sourceFor('url'))))
const manualEndpoint = ref(false)
const selectedMethod = computed(() => catalogMethods.value.find(item => {
  const keys = connectionType.value ? serviceTypes[connectionType.value].method : []
  return keys.every(({name}) => {
    const current = kind.value === 'http' ? sourceFor(name) ?? (name === 'method' ? 'GET' : undefined) : op.value?.[name]
    if (name === 'mode') return (current ?? 'jetstream') === (item.settings[name as keyof typeof item.settings] ?? 'jetstream')
    return current === item.settings[name as keyof typeof item.settings]
  })
})?.name ?? '')
const openApi = computed(() => endpoint.value?.method.settings.contracts)
const successCodes = computed(() => Object.keys(openApi.value?.responses ?? {}).filter(code => /^2(?:[0-9]{2}|XX)$/.test(code)).sort())
const responseCode = ref('')
const responseContract = computed(() => openApi.value?.responses?.[responseCode.value])
function installContract(direction: 'request' | 'response', schema: JsonSchema) {
  const id = 'OpenAPI.'+currentConnection.value?.name+'.'+endpoint.value?.method.name+'.'+direction+
    (direction === 'response' ? '.'+responseCode.value : '')
  emit('contract',direction === 'request' ? 'request-schema' : 'response-schema',id,schema)
}
const remapContracts = computed(() => [
  {title:'Вход', key:'source-schema', binding:str(op.value?.input,scriptPath.value ? 'ctx' : 'ctx.data')},
  {title:'Выход', key:'target-schema', binding:targetBinding.value},
])
const transportFields = computed(() => connectionType.value ? serviceTypes[connectionType.value].method : [])
const fieldWidgets: {key:string;label:string;mapOnly?:boolean}[] = [
  {key:'headers',label:'Заголовки',mapOnly:true},
  {key:'params',label:'Query-параметры',mapOnly:true},
  {key:'path-params',label:'Параметры пути',mapOnly:true},
  {key:'data',label:'Тело запроса'},
]
const httpLegacy: Record<string,string> = {url:'path',params:'query',data:'body'}
const hasOutput = computed(() => executesActivity.value || ['wait','subflow','iterator'].includes(type.value))
const requestFields = computed(() => (activityForm.value?.request ?? []).filter(field =>
  kind.value !== 'redis' || !['value','ttl-seconds'].includes(field.key) || op.value?.command === 'set'))
const responseFields = computed(() => activityForm.value?.response ?? [])
const executionFields = computed(() => activityForm.value?.execution ?? [])
const mailMode = ref<'fields' | 'jslt'>('fields')
const localTransport = computed(() => op.value?.transport !== undefined)
const smtpFields = computed(() => smtpValues.value.delivery === 'file'
  ? serviceTypes.mail.connection.filter(field => field.name === 'delivery')
  : serviceTypes.mail.connection.filter(field => field.name !== 'account'))
const smtpValues = computed(() => Object.fromEntries(Object.entries(map(op.value?.transport))
  .filter((entry): entry is [string, string | boolean | number] =>
    ['string','boolean','number'].includes(typeof entry[1]))))
const message = computed(() => ({...map(op.value?.message), ...map(map(props.step?.config).message)}))
const messageIssues = computed(() => {
  if (!localTransport.value || mailMode.value !== 'fields') return []
  const issues: string[] = []
  if (!str(message.value.from).trim()) issues.push('укажите отправителя')
  if (!str(message.value.to).trim() && (!Array.isArray(message.value.to) || !message.value.to.length))
    issues.push('укажите получателей')
  if (!str(message.value.subject).trim()) issues.push('укажите тему письма')
  if (typeof message.value.text !== 'string') issues.push('укажите текст письма')
  return issues
})
const mailPath = computed(() => str(op.value?.['message-transform']))
const mailSource = computed(() => mailPath.value ? props.scriptFor(mailPath.value) : undefined)
const tabs = computed(() => {
  const available: {id:Tab;label:string}[] = [{id:'step',label:'Шаг'}]
  if (connectionType.value && kind.value !== 'mail') available.push({id:'call',label:'Вызов'})
  if (kind.value === 'remap') available.push({id:'transform',label:'Преобразование'})
  else {
    if (kind.value === 'mail') available.push({id:'transport',label:'Транспорт SMTP'},{id:'request',label:'Письмо'})
    else if (kind.value === 'http' || requestFields.value.length) available.push({id:'request',label:'Запрос'})
    if (kind.value === 'http' || responseFields.value.length || hasOutput.value) available.push({id:'response',label:'Ответ'})
  }
  if (kind.value === 'http') available.push({id:'iteration',label:'Итерация'})
  if (executesActivity.value) available.push({id:'execution',label:'Исполнение'})
  available.push({id:'yaml',label:'YAML'})
  return available
})
watch(successCodes,codes => {responseCode.value = codes[0] ?? ''},{immediate:true})
watch([() => props.step, activityForm], () => {
  tab.value = activityForm.value?.firstTab ?? 'step'
  manualEndpoint.value = false
  mailMode.value = op.value?.['message-transform'] ? 'jslt' : 'fields'
},{immediate:true})
watch(tab, () => windowPanel.value?.scrollToTop(), {flush:'post'})
watch(tabs, available => { if (!available.some(item => item.id === tab.value)) tab.value = 'step' })
function tabId(value: Tab) { return tabPrefix+'-tab-'+value }
function panelId(value: Tab) { return tabPrefix+'-panel-'+value }
function navigateTabs(event: KeyboardEvent) {
  const keys = ['ArrowLeft','ArrowRight','Home','End']
  if (!keys.includes(event.key)) return
  const items = tabs.value
  const current = items.findIndex(item => item.id === tab.value)
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1
    : (current+(event.key === 'ArrowLeft' ? -1 : 1)+items.length)%items.length
  const target = items[index]
  if (!target) return
  event.preventDefault()
  tab.value = target.id
  nextTick(() => document.getElementById(tabId(target.id))?.focus())
}
defineExpose({focus: () => windowPanel.value?.focus(), hasInvalidInput: () => windowPanel.value?.hasInvalidInput() ?? false})
function input(event: Event) {
  return (event.target as HTMLInputElement).value
}
function integer(event: Event,key: string) {
  const text = input(event)
  if (!text) emit('setting',key,undefined)
  else if (/^\d+$/.test(text) && Number(text) >= (key === 'timeout' ? 1 : 0)) emit('setting',key,Number(text))
}
function sourceFor(key: string) {
  return map(props.step?.config)[key] ?? map(props.activitySettings.config)[key] ?? op.value?.[key]
    ?? op.value?.[httpLegacy[key] ?? key]
}
function changeHttp(key: string,value: unknown) {
  if (!props.step) return
  const stepConfig = map(props.step.config)
  const activityConfig = map(props.activitySettings.config)
  const local = Object.hasOwn(stepConfig,key)
  const shared = !local && Object.hasOwn(activityConfig,key)
  if (!local && !shared && op.value) {
    const legacy = httpLegacy[key]
    if (legacy && Object.hasOwn(op.value,legacy)) emit('operationField',legacy,undefined)
    emit('operationField',key,value)
    return
  }
  const config = {...(shared ? activityConfig : stepConfig)}
  if (value === undefined || value === '') delete config[key]
  else config[key] = value
  const updated = Object.keys(config).length ? config : undefined
  if (shared) emit('setting','config',updated)
  else emit('field','config',updated)
}
function applyEndpoint(event: Event) {
  const choice = endpoints.value.find(item => item.label === input(event))
  manualEndpoint.value = !choice
  if (!choice) return
  changeHttp('method',choice.method.settings.method)
  changeHttp('url',choice.method.settings.url)
}
function changeSmtpAccount(value: string) {
  const account = value.trim()
  emit('operationField','account',account || undefined)
  if (account && localTransport.value) {
    const transport = {...map(op.value?.transport)}
    for (const key of ['username','password','username-env','password-env']) delete transport[key]
    emit('operationField','transport',transport)
  }
}
function changeMailMode(event: Event) {
  const select = event.target as HTMLSelectElement
  const next = select.value === 'jslt' ? 'jslt' : 'fields'
  if (next === 'jslt' && Object.keys(message.value).some(key => !localTransport.value || !['from','to'].includes(key)) &&
      !window.confirm('Переключить способ настройки? Поля письма будут удалены из операции.')) {
    select.value = mailMode.value
    return
  }
  if (next === 'jslt' && localTransport.value) {
    saveMailInput(Object.fromEntries(Object.entries(message.value).filter(([key]) => ['from','to'].includes(key))))
  }
  emit('operationField',next === 'jslt' ? 'message' : 'message-transform',undefined)
  mailMode.value = next
}
function saveMailInput(message: YamlMap) {
  const config = {...map(props.step?.config)}
  if (Object.keys(message).length) config.message = message
  else delete config.message
  emit('field','config',Object.keys(config).length ? config : undefined)
}
function changeSmtp(key: string,value: string | boolean | number) {
  const updated = {...smtpValues.value}
  if (typeof value === 'string') value = value.trim()
  if (value === '') delete updated[key]
  else updated[key] = value
  emit('operationField','transport',updated)
}
function applySmtpPreset(settings: NonNullable<Connection['settings']>) {
  const transport: YamlMap = {delivery:'smtp'}
  for (const field of serviceTypes.mail.connection) {
    if (field.name === 'account') continue
    const value = settings[field.name]
    if (value === undefined || (field.pattern && !new RegExp('^'+field.pattern+'$').test(String(value)))) continue
    transport[field.name] = value
  }
  const account = str(op.value?.account) || str(settings.account)
  if (account && transport.delivery === 'smtp') {
    emit('operationField','account',account)
  } else if (transport.delivery === 'smtp') {
    for (const key of ['username','password','username-env','password-env']) {
      const value = smtpValues.value[key] ?? settings[key]
      if (value !== undefined) transport[key] = value
    }
  }
  emit('operationField','transport',transport)
}
function selectSmtpPreset(event: Event) {
  const select = event.target as HTMLSelectElement
  const preset = availableConnections.value.find(item => item.name === select.value)
  if (preset?.settings) applySmtpPreset(preset.settings)
  select.value = ''
}
function migrateSmtp() {
  const settings = currentConnection.value?.settings ?? {}
  applySmtpPreset(settings)
  const input = {...message.value}
  if (input.from === undefined && settings.from) input.from = settings.from
  if (input.to === undefined && settings.to) input.to = settings.to
  emit('operationField','connection',undefined)
  emit('operationField','message',undefined)
  saveMailInput(input)
}
function changeMessage(key: string,value: unknown) {
  const updated = {...message.value}
  if (value === undefined || (value === '' && key !== 'text')) delete updated[key]
  else updated[key] = value
  if (localTransport.value) {
    if (op.value?.message !== undefined) emit('operationField','message',undefined)
    saveMailInput(updated)
  } else emit('operationField','message',updated)
}
function applyMethod(event: Event) {
  const method = catalogMethods.value.find(item => item.name === input(event))
  if (!method) return
  for (const {name} of transportFields.value) {
    const value = method.settings[name as keyof typeof method.settings]
    if (value !== undefined && typeof value !== 'string') continue
    if (kind.value === 'http') changeHttp(name,value)
    else emit('operationField',name,value)
  }
}
function changeBranch(route: Step,key: string,value: unknown) {
  if (value === undefined || value === '') delete route[key]
  else route[key] = value
  emit('change')
}
function changeGoto(route: Step, name: string) {
  if (!name) {
    delete route.goto
    delete route.return_to
  } else if (Object.hasOwn(route,'return_to') && !Object.hasOwn(route,'goto')) route.return_to = name
  else route.goto = name
  emit('change')
}
function showScript(path: string) {
  viewedScript.value = path
  script.value?.showModal()
}
function itemSource(key: 'items'|'items-transform', value: unknown) {
  if (value !== undefined && value !== '') {
    emit('operationField',key === 'items' ? 'items-transform' : 'items',undefined)
  }
  emit('operationField',key,value)
  if (!op.value?.['items-transform']) emit('operationField','items-input-schema',undefined)
  if (op.value?.items === undefined && !op.value?.['items-transform']) emit('operationField','items-schema',undefined)
}
function addBranch() {
  if (!props.step) return
  const items = ensureList(props.step,'branches')
  items.push({case:'case_'+(items.length+1),steps:[]})
  emit('change')
}
function stepIcon() {
  if (type.value === 'iterator') return Repeat2
  if (type.value === 'goto') return CornerUpRight
  if (type.value === 'parallel') return Layers2
  if (type.value === 'wait') return Clock3
  if (type.value === 'conditional') return GitBranch
  if (kind.value === 'remap') return Braces
  if (kind.value === 'mail') return Mail
  return Workflow
}
</script>

<template>
  <InspectorWindow v-if="step" ref="windowPanel" :open="open" :content-key="selectionId" @close="emit('close')">
    <template #title>
      <div class="inspector-title" :class="'node-'+(kind || type)">
        <span class="node-icon"><component :is="stepIcon()" :size="20" /></span>
        <div><p>{{ description }}</p><h2>{{ title }}</h2></div>
      </div>
    </template>

    <template #footer>
      <p v-if="saveStatus" :class="saveStatus.error ? 'field-error' : 'status-checked'"
        :role="saveStatus.error ? 'alert' : 'status'">{{ saveStatus.message }}</p>
      <button class="button primary inspector-save" type="button" :disabled="saving" @click="emit('save')">
        <Save :size="17" /> {{ saving ? 'Сохранение…' : 'Сохранить изменения' }}
      </button>
    </template>

    <header class="inspector-tabs" role="tablist" aria-label="Разделы свойств" @keydown="navigateTabs">
      <button v-for="item of tabs" :id="tabId(item.id)" :key="item.id" role="tab" type="button"
        :aria-selected="tab === item.id" :aria-controls="panelId(item.id)" :tabindex="tab === item.id ? 0 : -1"
        @click="tab = item.id">{{ item.label }}</button>
    </header>
    <ul v-if="configurationIssues.length" class="field-error" aria-label="Ошибки конфигурации">
      <li v-for="issue in configurationIssues" :key="issue.path + issue.message">
        <button type="button" class="button compact" @click="editConfigurationIssue(issue.path)">{{ issue.path }} · {{ issue.message }}</button>
      </li>
    </ul>
    <datalist id="schema-options"><option v-for="schema of schemasList" :key="schema" :value="schema"/></datalist>

    <div v-show="tab === 'step'" :id="panelId('step')" :aria-labelledby="tabId('step')" class="inspector-content" role="tabpanel">
      <p v-if="owner" class="owner-label">Параллельный блок · {{ labelStep(owner) }}</p>
      <div class="property-section">
        <h3>Шаг</h3>
        <label v-if="!owner" class="property-row"><span>Имя</span><input :value="str(step.name)" @change="emit('field','name',input($event))"></label>
        <label v-if="executesActivity" class="property-row">
          <span>Activity</span>
          <input :value="str(step.activity)" list="activity-options" @change="emit('field','activity',input($event))">
          <datalist id="activity-options"><option v-for="activity of activityOptions" :key="activity" :value="activity"/></datalist>
        </label>
      </div>

      <div v-if="type === 'subflow'" class="property-section">
        <h3>Подпроцесс</h3>
        <label class="property-row"><span>Workflow</span>
          <select :value="str(step.workflow)" @change="emit('workflow',input($event))">
            <option value="">Выберите сценарий</option>
            <option v-if="step.workflow && !workflowOptions.some(item => item.name === step?.workflow)" :value="step.workflow">{{ step.workflow }}</option>
            <option v-for="item of workflowOptions" :key="item.name" :value="item.name">{{ item.name }}</option>
          </select>
        </label>
        <label v-if="step.workflow" class="property-row"><span>Task Queue</span><input :value="queue" @change="emit('queue',input($event))"></label>
        <InspectorYamlField label="Вход (YAML)" :value="step.input" map-only @value="emit('field','input',$event)" />
        <button type="button" class="button compact" @click="emit('openChild',step)"><Workflow :size="15" /> Открыть подпроцесс</button>
      </div>

      <div v-if="type === 'iterator'" class="property-section">
        <h3>Итератор</h3>
        <InspectorYamlField label="Список или путь к нему (YAML)" :value="step.items" :rows="2" @value="emit('field','items',$event)" />
        <InspectorYamlField label="Результат элемента (collect)" :value="step.collect" @value="emit('field','collect',$event)" />
        <p class="muted"><code>ctx.item</code> — элемент списка, <code>ctx.index</code> — его индекс с нуля.</p>
        <button class="property-link" @click="emit('openIterator',step)">
          <span>Открыть тело итератора · {{ list(step.steps).length }}</span><ChevronRight :size="16" />
        </button>
      </div>

      <div v-if="type === 'goto'" class="property-section">
        <h3>Целевой шаг</h3>
        <label class="property-row"><span>Шаг</span>
          <select :value="str(step.target)" @change="emit('field','target',input($event))">
            <option value="">Выберите шаг</option>
            <option v-if="step.target && !gotoTargets.some(item => item.name === step?.target)"
              :value="str(step.target)">{{ step.target }} (шаг отсутствует)</option>
            <option v-for="target of gotoTargets" :key="target.name" :value="target.name">{{ target.name }}</option>
          </select>
        </label>
        <button v-if="gotoTargets.some(item => item.name === step?.target)" class="property-link" @click="emit('gotoStep',str(step.target))">
          <span>Открыть целевой шаг</span><ChevronRight :size="16" />
        </button>
      </div>

      <div v-if="type === 'wait'" class="property-section">
        <h3>Ожидание</h3>
        <label class="property-row"><span>Сигналы</span><input :value="waitSignals" @change="emit('field','signals',input($event).split(',').map(signal => signal.trim()).filter(Boolean))"></label>
        <label class="property-row"><span>Таймаут</span><input :value="str(step.timeout)" placeholder="360h" @change="emit('field','timeout',input($event))"></label>
      </div>

      <div v-if="type === 'parallel'" class="property-section">
        <h3>Активности</h3>
        <p v-if="!list(step.activities).length" class="muted">Перетащите Activity из ленты внутрь блока.</p>
        <button v-for="member of list(step.activities)" :key="stepName(member)" class="property-link" @click="emit('member',member,step)">
          <span>{{ labelStep(member) }}</span><ChevronRight :size="16" />
        </button>
      </div>

      <div v-if="type === 'conditional' || routes.length" class="property-section">
        <h3>Ветвление</h3>
        <template v-if="type === 'conditional'">
          <label class="property-row"><span>Условие</span><input :value="str(step.condition)" @change="emit('field','condition',input($event))"></label>
          <label class="property-row"><span>{{ step.condition === 'on_wait_result' ? 'Шаг ожидания' : 'Источник' }}</span>
            <input :value="str(step.source) || (step.condition === 'on_wait_result' ? str(step.wait_name) : '')"
              @change="emit('field',step.condition === 'on_wait_result' && step.wait_name && !step.source ? 'wait_name' : 'source',input($event))">
          </label>
          <label v-if="step.activity || step.condition === 'on_failure'" class="property-row"><span>Обработчик</span><input :value="str(step.activity)" @change="emit('field','activity',input($event))"></label>
        </template>
        <details v-for="(route,index) of routes" :key="index" class="route-details">
          <summary>{{ route.label }}<small v-if="branchTarget(route.data)"> → {{ branchTarget(route.data) }}</small></summary>
          <InspectorYamlField v-if="Object.hasOwn(route.data,'case')" label="Значение case (YAML)" :value="route.data.case" :rows="1"
            @value="changeBranch(route.data,'case',$event)" />
          <template v-if="type === 'conditional' && route.data !== step.on_error && !insideIterator">
            <label class="property-row"><span>Переход goto</span>
              <select :value="branchTarget(route.data)" @change="changeGoto(route.data,input($event))">
                <option value="">Следующий шаг</option>
                <option v-if="branchTarget(route.data) && !gotoTargets.some(item => item.name === branchTarget(route.data))"
                  :value="branchTarget(route.data)">{{ branchTarget(route.data) }} (шаг отсутствует)</option>
                <option v-for="target in gotoTargets" :key="target.name" :value="target.name">{{ target.name }}</option>
              </select>
            </label>
            <button v-if="gotoTargets.some(item => item.name === branchTarget(route.data))"
              class="property-link" @click="emit('gotoStep',branchTarget(route.data))">
              <span>Открыть целевой шаг</span><ChevronRight :size="16" />
            </button>
          </template>
          <button class="property-link" @click="emit('branch',step,route.data,route.label)">
            <span>Открыть шаги ветки</span><ChevronRight :size="16" />
          </button>
        </details>
        <div v-if="type === 'conditional'" class="registry-actions">
          <button class="button compact" @click="addBranch"><Plus :size="15" /> Ветка</button>
          <button v-if="!step.default" class="button compact" @click="emit('field','default',{steps:[]})"><Plus :size="15" /> Default</button>
        </div>
      </div>

      <button class="button compact danger" @click="emit('remove')"><Trash2 :size="15" /> {{ owner ? 'Удалить из блока' : 'Удалить шаг' }}</button>
    </div>

    <div v-if="op && connectionType && kind !== 'mail'" v-show="tab === 'call'" :id="panelId('call')" :aria-labelledby="tabId('call')"
      class="inspector-content" role="tabpanel">
      <div class="property-section">
        <h3>Операция <code>{{ operation?.version }}</code></h3>
        <label class="property-row"><span>Сервис</span>
          <select :value="str(op.connection)" @change="emit('operationField','connection',input($event))">
            <option value="">Выберите из каталога</option>
            <option v-if="op.connection && !currentConnection" :value="str(op.connection)">{{ op.connection }} (из YAML)</option>
            <option v-for="item in availableConnections" :key="item.name" :value="item.name">{{ item.name }}</option>
          </select>
        </label>
        <button type="button" class="button compact" @click="emit('catalog',currentConnection?.name)">
          {{ currentConnection ? 'Настроить '+currentConnection.name : 'Открыть каталог сервисов' }}
        </button>
        <code v-if="currentConnection?.base_url" class="connection-address">{{ currentConnection.base_url }}</code>
        <label v-if="kind !== 'http' && catalogMethods.length" class="property-row"><span>Метод из каталога</span>
          <select :value="selectedMethod" @change="applyMethod">
            <option value="" disabled>Выберите метод</option>
            <option v-for="item of catalogMethods" :key="item.name" :value="item.name">{{ item.name }}</option>
          </select>
        </label>
        <template v-if="kind === 'http'">
          <label v-if="endpoints.length" class="property-row"><span>Endpoint</span>
            <select :value="manualEndpoint ? '' : endpoint?.label ?? ''" @change="applyEndpoint">
              <option value="">Указать вручную</option>
              <option v-for="item in endpoints" :key="item.label" :value="item.label">{{ item.label }}</option>
            </select>
          </label>
          <template v-if="manualEndpoint || !endpoint">
            <label class="property-row"><span>Метод</span>
              <select :value="str(sourceFor('method'),'GET')" @change="changeHttp('method',input($event))">
                <option v-for="method of httpMethods" :key="method">{{ method }}</option>
              </select>
            </label>
            <label class="property-row"><span>Путь HTTP</span><input aria-label="URL" :value="str(sourceFor('url'))" @change="changeHttp('url',input($event))"></label>
          </template>
        </template>
        <template v-else>
            <label v-for="field of transportFields" :key="field.name" class="property-row">
              <span>{{ field.label }}</span>
              <select v-if="field.options" :value="str(op[field.name])" @change="emit('operationField',field.name,input($event))">
                <option value="">По умолчанию</option>
                <option v-for="option of field.options" :key="option">{{ option }}</option>
              </select>
              <input v-else :value="str(op[field.name])" @change="emit('operationField',field.name,input($event))">
            </label>
        </template>
      </div>
    </div>

    <div v-if="op && kind === 'mail'" v-show="tab === 'transport'" :id="panelId('transport')"
      :aria-labelledby="tabId('transport')" class="inspector-content" role="tabpanel">
      <div class="property-section">
        <h3>Конфигурация SMTP</h3>
        <template v-if="localTransport">
          <label class="property-row"><span>Профиль SMTP из каталога</span>
            <select @change="selectSmtpPreset">
              <option value="">Выберите профиль, чтобы скопировать настройки</option>
              <option v-for="item in availableConnections" :key="item.name" :value="item.name">{{ item.name }}</option>
            </select>
          </label>
          <button type="button" class="button compact" @click="emit('catalog')">Открыть каталог SMTP-профилей</button>
          <p v-if="smtpValues.password" class="field-error" role="alert">В старой версии сохранён пароль. Укажите SMTP-аккаунт, чтобы заменить его перед публикацией.</p>
          <CatalogFields :fields="smtpFields" :values="smtpValues" @field="changeSmtp" />
          <p v-if="smtpValues.delivery === 'smtp'" class="muted">При ошибке SMTP worker сохраняет письмо в EML.</p>
        </template>
        <template v-else>
          <h3>Почтовое подключение</h3>
          <label class="property-row"><span>Подключение</span>
            <select :value="str(op.connection)" @change="emit('operationField','connection',input($event))">
              <option value="">Выберите почтовое подключение</option>
              <option v-if="op.connection && !currentConnection" :value="str(op.connection)">{{ op.connection }} (из YAML)</option>
              <option v-for="item in availableConnections" :key="item.name" :value="item.name">{{ item.name }}</option>
            </select>
          </label>
          <button type="button" class="button compact" @click="migrateSmtp">Перенести SMTP в конфигурацию активности</button>
          <p class="muted">Если адреса приходили из окружения подключения, задайте их во входных параметрах письма.</p>
        </template>
        <label v-if="localTransport ? smtpValues.delivery === 'smtp' : currentConnection?.settings?.delivery !== 'file'" class="property-row">
          <span>SMTP-аккаунт</span>
          <input :value="str(op.account)" :placeholder="str(currentConnection?.settings?.account,'Имя аккаунта из окружения worker')"
            @change="changeSmtpAccount(input($event))">
        </label>
        <p v-for="issue in callIssues" :key="issue" class="field-error" role="alert">{{ issue }}</p>
      </div>
    </div>

    <div v-if="op && (kind === 'mail' || kind === 'http' || requestFields.length)" v-show="tab === 'request'"
      :id="panelId('request')" :aria-labelledby="tabId('request')" class="inspector-content" role="tabpanel">
      <details v-if="previousOutputs.length" class="property-details">
        <summary>Данные предыдущих шагов в ctx.data</summary>
        <div v-for="item of previousOutputs" :key="item.key">
          <code>ctx.data.{{ item.key }}</code> · {{ item.step }} · <code>{{ item.path }}</code>
          <SchemaContract v-if="item.schema" title="Контракт значения" :schema="own(schemas,item.schema)" />
        </div>
      </details>
      <div class="property-section">
        <SchemaContract v-if="kind !== 'http' && (declaredRequestSchema || ioContract?.request)" title="Контракт запроса"
          :name="declaredRequestSchema" :schema="declaredRequestSchema ? own(schemas,declaredRequestSchema) : ioContract?.request" />
        <template v-if="kind === 'mail'">
          <h3>Параметры письма</h3>
          <label class="property-row"><span>Источник данных</span>
            <select :value="mailMode" @change="changeMailMode">
              <option value="fields">Поля письма</option>
              <option value="jslt">Шаблон JSLT</option>
            </select>
          </label>
          <p v-for="issue in messageIssues" :key="issue" class="field-error" role="alert">{{ issue }}</p>
          <template v-if="mailMode === 'fields' || localTransport">
            <label class="property-row"><span>Отправитель (From)</span>
              <input :value="str(message.from)" :placeholder="localTransport ? 'Адрес или ctx.mail.from' : 'Из прежнего подключения'"
                @change="changeMessage('from',input($event))">
            </label>
            <InspectorYamlField label="Получатели (To, YAML-список, адрес или ctx.*)" :value="message.to"
              :rows="2" @value="changeMessage('to',$event)" />
          </template>
          <template v-if="mailMode === 'fields'">
            <label class="property-row"><span>Тема (Subject)</span>
              <input :value="str(message.subject)" @change="changeMessage('subject',input($event))">
            </label>
            <label class="property-field"><span>Текст</span>
              <textarea :value="str(message.text)" rows="4" @change="changeMessage('text',input($event))" />
            </label>
            <InspectorYamlField label="Вложения (список артефактов или ctx.*)" :value="message.attachments"
              :rows="2" @value="changeMessage('attachments',$event)" />
            <p class="muted" v-pre>В теме и тексте можно использовать {{ctx.policy_id}}.</p>
          </template>
          <template v-else>
          <label class="property-row"><span>Файл JSLT</span>
            <input :value="mailPath" placeholder="mappings/mail.jslt"
              @change="emit('operationField','message-transform',input($event).trim())">
          </label>
          <button v-if="!mailPath" type="button" class="button compact" @click="emit('mailTemplate',{path:''})">
            Создать шаблон
          </button>
          <template v-else>
            <p v-if="mailSource === undefined" class="field-error" role="alert">Файл шаблона отсутствует в комплекте.</p>
            <label class="property-field"><span>JSLT шаблона</span>
              <textarea :key="mailPath" :value="mailSource ?? ''" rows="8" spellcheck="false"
                @change="emit('mailTemplate',{path:mailPath,content:input($event)})" />
            </label>
            <p class="muted">Шаблон получает <code>ctx</code> и возвращает <code>subject</code>, <code>text</code> и, при необходимости, <code>attachments</code> с файловыми артефактами. Для локального транспорта добавьте <code>from</code> и <code>to</code> в шаблон или в поля выше.</p>
          </template>
          </template>
        </template>
        <template v-if="kind === 'http'">
          <details v-if="openApi?.parameters?.length" class="property-details" open>
            <summary>Параметры OpenAPI</summary>
            <div v-for="parameter of openApi.parameters" :key="parameter.in+':'+parameter.name">
              <code>{{ parameter.in }} · {{ parameter.name }}</code> · {{ parameter.required ? 'обязательный' : 'необязательный' }}
              <SchemaContract v-if="parameter.schema !== undefined" title="Тип параметра" :schema="parameter.schema" />
            </div>
          </details>
          <SchemaContract v-if="op['request-schema'] || openApi?.request !== undefined" title="Контракт тела запроса"
            :name="str(op['request-schema'])" :schema="own(schemas,str(op['request-schema'])) ?? openApi?.request" />
          <SchemaContract v-for="(schema,media) of openApi?.requestMedia" :key="media"
            :title="'Тело запроса · '+media" :schema="schema" />
          <button v-if="openApi?.request !== undefined" class="button compact" @click="installContract('request',openApi.request)">
            Применить схему запроса в сценарии
          </button>
          <p v-if="requiredPathParameters.length">
            Ключи в «Параметрах пути» должны совпадать с URL:
            <code>{{ requiredPathParameters.join(', ') }}</code>.
          </p>
          <p v-if="missingPathParameters.length" class="field-error" role="alert">
            Заполните: <code>{{ missingPathParameters.map(name => 'path-params.'+name).join(', ') }}</code>.
          </p>
          <InspectorYamlField
            v-for="widget of fieldWidgets" :key="widget.key" :label="widget.label" :value="sourceFor(widget.key)" :map-only="widget.mapOnly"
            @value="changeHttp(widget.key,$event)"
          />
        </template>
        <ActivityOperationField v-for="field of requestFields" :key="field.key" :field="field"
          :value="op[field.key]" @value="emit('operationField',field.key,$event)" />
      </div>
    </div>

    <div v-if="kind !== 'remap' && (kind === 'http' || responseFields.length || hasOutput)" v-show="tab === 'response'"
      :id="panelId('response')" :aria-labelledby="tabId('response')" class="inspector-content" role="tabpanel">
      <div v-if="op && (kind === 'http' || responseFields.length || ioContract?.response)" class="property-section">
        <SchemaContract v-if="kind !== 'http' && (declaredResponseSchema || ioContract?.response)" title="Контракт ответа"
          :name="declaredResponseSchema" :schema="declaredResponseSchema ? own(schemas,declaredResponseSchema) : ioContract?.response" />
        <ActivityOperationField v-for="field of responseFields" :key="field.key" :field="field"
          :value="op[field.key]" @value="emit('operationField',field.key,$event)" />
        <template v-if="kind === 'http'">
          <label v-if="successCodes.length" class="property-row"><span>Код ответа OpenAPI</span>
            <select v-model="responseCode"><option v-for="code of successCodes" :key="code">{{ code }}</option></select>
          </label>
          <SchemaContract v-if="responseContract !== undefined" title="Контракт OpenAPI" :schema="responseContract" />
          <template v-for="(media,status) of openApi?.responseMedia" :key="status">
            <SchemaContract v-for="(schema,type) of media" :key="type" :title="status+' · '+type" :schema="schema" />
          </template>
          <button v-if="responseContract !== undefined" class="button compact" @click="installContract('response',responseContract)">
            Применить схему ответа в сценарии
          </button>
          <SchemaContract v-if="op['response-schema']" title="Схема ответа в сценарии" :name="str(op['response-schema'])"
            :schema="own(schemas,str(op['response-schema']))" />
          <label class="property-row"><span>JSLT для ответа</span><input :value="str(op['response-transform'])"
            @change="emit('operationField','response-transform',input($event))"></label>
          <button v-if="op['response-transform']" class="property-link" @click="showScript(str(op['response-transform']))">
            <span>Открыть JSLT ответа</span><ChevronRight :size="16" />
          </button>
          <label class="property-row"><span>Схема результата</span><input :value="str(op['result-schema'])" list="schema-options"
            @change="emit('operationField','result-schema',input($event))"></label>
          <label class="property-row"><span>Имя результата</span><input :value="str(op['result-key'])"
            @change="emit('operationField','result-key',input($event))"></label>
          <details v-if="op['result-schema']" class="property-details">
            <summary>Поля результата</summary>
            <SchemaContract title="Результат" :name="str(op['result-schema'])"
              :schema="own(schemas,str(op['result-schema']))" :binding="targetBinding" />
          </details>
        </template>
      </div>
      <div v-if="kind === 'mail'" class="property-section">
        <h3>Результат письма</h3>
        <dl class="catalog-settings">
          <dt><code>message_id</code></dt><dd>Идентификатор письма</dd>
          <dt><code>status</code></dt><dd><code>OK</code> или <code>SAVED</code> при ошибке SMTP</dd>
          <dt><code>message_file</code></dt><dd>Артефакт, если EML сохранён</dd>
        </dl>
      </div>
      <div v-if="hasOutput" class="property-section">
        <InspectorYamlField label="Выход в ctx.data (YAML)" :value="step.output" @value="emit('field','output',$event)" />
      </div>
    </div>

    <div v-if="op && kind === 'remap'" v-show="tab === 'transform'"
      :id="panelId('transform')" :aria-labelledby="tabId('transform')" class="inspector-content" role="tabpanel">
      <div class="property-section">
        <h3>Преобразование <code>{{ operation?.version }}</code></h3>
        <label class="property-row"><span>Вход</span><input :value="str(op.input)" :placeholder="scriptPath ? 'ctx' : 'ctx.data'" @change="emit('operationField','input',input($event))"></label>
        <label v-for="key of ['source-schema','target-schema']" :key="key" class="property-row">
          <span>{{ key === 'source-schema' ? 'Схема входа' : 'Схема выхода' }}</span>
          <input :value="str(op[key])" list="schema-options" required
                 @change="emit('operationField',key,input($event))">
        </label>
        <label class="property-row"><span>Имя результата</span><input :value="str(op['result-key'])" @change="emit('operationField','result-key',input($event))"></label>
        <details class="property-details">
          <summary>Поля входа и выхода</summary>
          <SchemaContract v-for="contract in remapContracts" :key="contract.key" :title="contract.title"
            :name="str(op[contract.key])" :schema="own(schemas,str(op[contract.key]))" :binding="contract.binding" />
        </details>
        <button v-if="scriptPath" class="property-link" @click="showScript(scriptPath)"><span>JSLT · {{ scriptPath }}</span><ChevronRight :size="16" /></button>
        <button v-else class="property-link" @click="rules?.showModal()"><span>Соответствие полей <small>{{ Object.keys(map(op.fields)).length }}</small></span><ChevronRight :size="16" /></button>
      </div>
      <div v-if="hasOutput" class="property-section">
        <InspectorYamlField label="Выход в ctx.data (YAML)" :value="step.output" @value="emit('field','output',$event)" />
      </div>
    </div>

    <div v-if="op && kind === 'http'" v-show="tab === 'iteration'" :id="panelId('iteration')" :aria-labelledby="tabId('iteration')"
      class="inspector-content" role="tabpanel">
      <div class="property-section">
        <h3>Итерация HTTP</h3>
        <p class="muted">Запросы выполняются по порядку. Параметры текущего элемента доступны через <code>item</code>.</p>
        <InspectorYamlField label="Коллекция (YAML)" :value="op.items" :rows="1" @value="itemSource('items',$event)" />
        <label class="property-row"><span>Или файл JSLT для списка</span><input :value="str(op['items-transform'])"
          @change="itemSource('items-transform',input($event))"></label>
        <button v-if="op['items-transform']" class="property-link" @click="showScript(str(op['items-transform']))">
          <span>Открыть JSLT списка</span><ChevronRight :size="16" />
        </button>
        <label v-for="field in [
          {key:'items-input-schema', label:'Схема контекста JSLT', show:!!op['items-transform']},
          {key:'items-schema', label:'Схема списка', show:iteration},
        ].filter(item => item.show)" :key="field.key" class="property-row">
          <span>{{ field.label }}</span><input :value="str(op[field.key])" list="schema-options" @change="emit('operationField',field.key,input($event))">
        </label>
        <details v-if="op['items-input-schema'] || op['items-schema']" class="property-details">
          <summary>Поля входа итерации</summary>
          <SchemaContract v-if="op['items-input-schema']" title="Контекст JSLT" :name="str(op['items-input-schema'])"
            :schema="own(schemas,str(op['items-input-schema']))" binding="ctx" />
          <SchemaContract v-if="op['items-schema']" title="Коллекция" :name="str(op['items-schema'])"
            :schema="own(schemas,str(op['items-schema']))" :binding="str(op.items) || 'JSLT → список'" />
        </details>
      </div>
    </div>

    <div v-if="executesActivity" v-show="tab === 'execution'" :id="panelId('execution')" :aria-labelledby="tabId('execution')"
      class="inspector-content" role="tabpanel">
      <div class="property-section">
        <h3>Параметры Activity</h3>
        <label class="property-row"><span>Таймаут, с</span><input type="number" min="1" :value="activitySettings.timeout as number | undefined" @change="integer($event,'timeout')"></label>
        <label class="property-row"><span>Попытки</span><input type="number" min="0" :value="activitySettings.retries as number | undefined" @change="integer($event,'retries')"></label>
        <InspectorYamlField v-if="!op || kind === 'http' || step.config" label="Config шага (YAML)" :value="step.config" map-only @value="emit('field','config',$event)" />
      </div>
      <div v-if="op && executionFields.length" class="property-section">
        <h3>Параметры вызова</h3>
        <ActivityOperationField v-for="field of executionFields" :key="field.key" :field="field" :value="op[field.key]"
          @value="emit('operationField',field.key,$event)" />
      </div>
    </div>

    <div v-show="tab === 'yaml'" :id="panelId('yaml')" :aria-labelledby="tabId('yaml')" class="inspector-content" role="tabpanel">
      <div class="property-section">
        <h3>Шаг</h3>
        <pre class="yaml-snippet">{{ yamlText(step) }}</pre>
      </div>
      <div v-if="Object.keys(activitySettings).length" class="property-section">
        <h3>Настройки Activity <code>{{ step.activity }}</code></h3>
        <pre class="yaml-snippet">{{ yamlText(activitySettings) }}</pre>
      </div>
      <div v-if="op" class="property-section">
        <h3>Операция <code>{{ operation?.version }}</code></h3>
        <pre class="yaml-snippet">{{ yamlText(op) }}</pre>
      </div>
    </div>
    <dialog ref="script" class="editor-dialog mapping-dialog">
      <header class="dialog-header"><h2>{{ viewedScript }}</h2><button class="icon-button" aria-label="Закрыть" @click="script?.close()"><X :size="18" /></button></header>
      <div v-if="op && kind === 'remap'" class="schema-contracts">
        <SchemaContract v-for="contract in remapContracts" :key="contract.key" :title="contract.title"
          :name="str(op[contract.key])" :schema="own(schemas,str(op[contract.key]))" :binding="contract.binding" />
      </div>
      <pre v-if="scriptBody" class="yaml-document">{{ scriptBody }}</pre>
      <p v-else class="dialog-message">Добавьте файл преобразования в комплект.</p>
    </dialog>
    <dialog ref="rules" class="editor-dialog mapping-dialog">
      <header class="dialog-header"><h2>Соответствие полей</h2><button class="icon-button" aria-label="Закрыть" @click="rules?.close()"><X :size="18" /></button></header>
      <RemapRules v-if="op && kind === 'remap'" :key="operation?.version" :operation="op" :schemas="schemas" @fields="emit('operationField','fields',$event)" />
    </dialog>
  </InspectorWindow>
</template>
