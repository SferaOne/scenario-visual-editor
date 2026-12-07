<script setup lang="ts">
import { mailTemplatePath, newMailTemplate } from '../utils/activity-forms'
import { activityConfigurationIssues } from '../utils/activity-configuration'
import { contractIssues, useActivityContracts } from '../utils/activity-contracts'
import {
  Archive, Braces, Check, ChevronDown, CircleHelp, Clock3, CornerUpRight, Database, Download, FileCode2, FilePlus2,
  FolderOpen, GitBranch, Save, Globe2, Layers2, Mail, Moon, Network, Radio, Repeat2, Settings2, Split, Sun, Upload, Workflow, X,
} from '@lucide/vue'
import {
  asText, branches, componentDrag, components, ensureList, ensureMap, exportZip, fileBytes, findReference,
  importZip, isMap, isScenario, labelStep, list, makeFile, map, maxWorkspaceBytes, mergeFiles, own, palette,
  scenarioName, yamlText, stepList, stepName, stepType, str, validateWorkspace,
  type Anchors, type ComponentSpec, type ScenarioRevisionRef, type Point, type Step, type WorkspaceFile, type YamlMap,
} from '../utils/scenario'
import type { JsonSchema } from '../utils/openapi'
import type { Connection } from '../utils/connections'

interface Scope {
  id: string
  file: WorkspaceFile
  container: YamlMap
  label: string
  top: boolean
}
interface Selection { step: Step; owner?: Step }

const files = ref<WorkspaceFile[]>([])
const sequence = ref<Scope[]>([])
const selection = ref<Selection>()
const theme = ref<'mocha'|'latte'>('mocha')
const sourceLabel = ref('')
const workspaceEntry = ref('')
const workspaceName = computed(() => {
  const entry = files.value.find(file => file.path === workspaceEntry.value)
  return entry ? scenarioName(entry) : ''
})
const managedScenario = ref<ScenarioRevisionRef>()
const saving = ref(false)
const saveStatus = ref<{message:string;error?:boolean}>()
let workspaceGeneration = 0
const hasUnsavedImports = ref(false)
const notice = ref('')
const noticeError = ref(false)
const checked = ref(false)
const issues = ref<string[]>([])
const fileInput = ref<HTMLInputElement>()
const directoryInput = ref<HTMLInputElement>()
const inspector = ref<{focus: () => void; hasInvalidInput: () => boolean}>()
const propertiesButton = ref<HTMLButtonElement>()
const inspectorOpen = ref(false)
const graph = ref<{ fit: () => void; panelPoint: () => Point }>()
const modal = ref<HTMLDialogElement>()
const modalMode = ref<'yaml'|'issues'|'new'>('yaml')
const exportMenu = ref<HTMLDetailsElement>()
const exportingWorker = ref(false)
const registry = ref<{
  show: (preferred?: string, version?: number) => void
  downloadWorkerPackage: (id: string, version: number, entry: string) => Promise<void>
  saveWorkspace: (target?: ScenarioRevisionRef) => Promise<{result:ScenarioRevisionRef;active:boolean}>
}>()
const connectionSettings = ref<{ show: (connection?: string) => void }>()
const connections = ref<Connection[]>([])
const newName = ref('')
const newPath = ref('')
const menu = ref<{ after: string; x: number; y: number }>()
const ident = new WeakMap<YamlMap,string>()
const layouts = reactive(new Map<string, Map<string,Point>>())
const anchors = reactive(new Map<string,Anchors>())
const expanded = reactive(new Set<string>())
const pending = reactive(new Map<string,Step[]>())
let serial = 0

const icons = { goto: CornerUpRight, iterator: Repeat2, http: Globe2, 'http-iterator': Globe2, grpc: Network, kafka: Radio, nats: Split, rabbitmq: Radio, redis: Database, mail: Mail, remap: Braces, subflow: Workflow, wait: Clock3, conditional: GitBranch, parallel: Layers2 }
const choices = computed(() => files.value.filter(isScenario).sort((a,b) => a.path.localeCompare(b.path)))
const scope = computed(() => sequence.value.at(-1))
const insideIterator = computed(() => sequence.value.slice(sequence.value.findLastIndex(level => level.top)+1)
  .some(level => stepType(level.container) === 'iterator'))
const nodes = computed(() => scope.value ? stepList(scope.value.container,'steps').filter(isMap) : [])
const drafts = computed(() => scope.value ? pending.get(scope.value.id) ?? [] : [])
const layout = computed(() => scope.value ? layouts.get(scope.value.id)! : new Map<string,Point>())
const selectedId = computed(() => selection.value ? idFor(selection.value.step) : null)
const memberCount = computed(() => nodes.value.reduce((count,step) => count+list(step.activities).length,0))
const activeFile = computed(() => scope.value?.file)
const gotoTargets = computed(() => list(map(activeFile.value?.yaml?.pipeline).steps)
  .map(step => ({name:str(step.name),label:labelStep(step)})).filter(step => step.name))
const exportTitle = computed(() => activeFile.value ? asText(activeFile.value) : '')
const definitions = computed(() => catalogFile()?.data ?? {})
const schemaDefinitions = computed(() => schemaFile()?.data ?? {})
const previousOutputs = computed(() => {
  const step = selection.value?.owner ?? selection.value?.step
  const stop = step ? nodes.value.indexOf(step) : -1
  if (stop < 1) return []
  const outputs = new Map<string,{key:string;path:string;step:string;schema?:string}>()
  for (const previous of nodes.value.slice(0,stop)) {
    if (stepType(previous) !== 'sequential') continue
    const raw = previous.output
    const aliases = typeof raw === 'string' ? raw.split(/[,;|]/).map(value => value.trim()).filter(Boolean)
      : Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string') : []
    const bindings = isMap(raw) ? Object.entries(raw) : aliases.map(key => [key,key])
    const op = activeCatalogEntry(previous)?.data
    for (const [key,source] of bindings) {
      if (typeof key !== 'string' || typeof source !== 'string') continue
      const resultKey = str(op?.['result-key'])
      const resultSchema = str(op?.['result-schema']) || str(op?.['target-schema']) ||
        (!op?.['response-transform'] && op?.items === undefined && !op?.['items-transform'] ? str(op?.['response-schema']) : '')
      outputs.set(key,{key,path:source,step:labelStep(previous),schema:source === resultKey ? resultSchema : undefined})
    }
  }
  return [...outputs.values()]
})
const bindingNames = computed(() => {
  const config = map(activeFile.value?.yaml?.activities)
  return [...new Set([...Object.keys(config),...Object.keys(definitions.value).map(key => key.replace(/@[^@]+$/,''))])].sort()
})
const workflows = computed(() => {
  if (!activeFile.value) return []
  const known = Object.entries(map(activeFile.value.yaml?.workflows)).map(([alias,value]) =>
    ({ name:alias, path:str(map(value).scenario), queue:str(map(value)['task-queue']) }))
  for (const file of choices.value) {
    const name = scenarioName(file)
    if (file.path !== activeFile.value.path && !known.some(entry => entry.name === name)) {
      known.push({ name, path:relativePath(activeFile.value.path,file.path),queue:'' })
    }
  }
  return known
})

function idFor(object: YamlMap): string {
  const raw = toRaw(object)
  const previous = ident.get(raw)
  if (previous) return previous
  const id = 'node-'+ ++serial
  ident.set(raw,id)
  return id
}
function feedback(message: string, error=false) {
  notice.value = message
  noticeError.value = error
}
function mark(file = activeFile.value) {
  saveStatus.value = undefined
  if (file) file.dirty = true
  checked.value = false
}
function specIcon(key: string) {
  return icons[key as keyof typeof icons] ?? Database
}
function activeCatalogEntry(step: Step) {
  const name = str(step.activity)
  if (!name) return
  const bound = str(own(catalogFile()?.bindings ?? {},name))
  const version = bound || (own(definitions.value,name) ? name : name+'@1')
  const data = version ? own(definitions.value,version) : undefined
  return version && isMap(data) ? { version,data } : undefined
}
function kindOf(step: Step) {
  const type = stepType(step)
  if (type !== 'sequential') return type
  const operation = activeCatalogEntry(step)?.data
  const kind = str(operation?.kind)
  if (kind === 'http' && (operation?.items !== undefined || operation?.['items-transform'])) return 'http-iterator'
  return kind || (map(step.config).method ? 'http' : 'sequential')
}
function catalogFile() {
  for (const file of files.value) {
    if (file.yaml && /(?:^|\/)(?:java-)?catalog\.ya?ml$/i.test(file.path)) {
      return { file,data:file.yaml,bindings:files.value.find(item => item.path === 'bindings.yaml')?.yaml ?? {} }
    }
  }
  const releases = files.value.filter(file => isMap(file.yaml?.catalog) && isMap(file.yaml?.bindings))
  const release = releases.find(file => findReference(files.value,file.path,file.yaml?.scenario)?.path === activeFile.value?.path) ?? releases[0]
  if (release) return { file:release,data:map(release.yaml?.catalog),bindings:map(release.yaml?.bindings) }
}
function schemaFile() {
  const file = files.value.find(item => item.yaml && /(?:^|\/)(?:java-)?schemas\.ya?ml$/i.test(item.path))
  if (file?.yaml) return {file,data:file.yaml}
  const embedded = files.value.find(item => isMap(item.yaml?.schemas))
  if (embedded) return {file:embedded,data:map(embedded.yaml?.schemas)}
}
function attachContract(field: 'request-schema' | 'response-schema', hint: string, schema: JsonSchema) {
  let target = schemaFile()
  if (!target) {
    const file = makeFile('java-schemas.yaml','{}\n')
    files.value.push(file)
    target = schemaFile()
  }
  if (!target) return
  const content = yamlText(schema)
  let name = hint+'@1'
  for (let version=2; Object.hasOwn(target.data,name) && yamlText(target.data[name]) !== content; version++) name = hint+'@'+version
  if (!Object.hasOwn(target.data,name)) setField(target.data,name,schema,target.file)
  updateOperation(field,name)
}
function relativePath(parent: string, target: string) {
  const from = parent.split('/').slice(0,-1)
  const to = target.split('/')
  while (from[0] && from[0] === to[0]) {
    from.shift()
    to.shift()
  }
  return from.length ? '../'.repeat(from.length)+to.join('/') : './'+to.join('/')
}
function select(step: Step | null, owner?: Step) {
  selection.value = step ? { step,owner } : undefined
  if (!step) inspectorOpen.value = false
}
function selectOnGraph(step: Step | null, owner?: Step) {
  if (!inspectorOpen.value) select(step,owner)
}
function showInspector(focus = false) {
  if (!selection.value) return
  inspectorOpen.value = true
  if (focus) nextTick(() => inspector.value?.focus())
}
function editOnGraph(step: Step, owner?: Step, keyboard = false) {
  select(step,owner)
  showInspector(keyboard)
}
function closeInspector() {
  inspectorOpen.value = false
  nextTick(() => propertiesButton.value?.focus({preventScroll:true}))
}
function registerScope(file: WorkspaceFile, container: YamlMap, label: string, top: boolean) {
  const id = file.path+'|'+idFor(container)
  if (!layouts.has(id)) {
    layouts.set(id,new Map())
    const group = stepList(container,'steps').find(step => isMap(step) && stepType(step) === 'parallel')
    if (group) expanded.add(idFor(group))
  }
  return { id,file,container,label,top }
}
function selectScope() {
  inspectorOpen.value = false
  const first = nodes.value[1] ?? nodes.value[0]
  select(first ?? null)
  menu.value = undefined
  feedback('')
}
function openFile(file: WorkspaceFile, preserve=false) {
  if (!isScenario(file)) return
  const next = registerScope(file,map(file.yaml?.pipeline),scenarioName(file),true)
  sequence.value = preserve ? [...sequence.value,next] : [next]
  selectScope()
}
function gotoStep(name: string) {
  const file = activeFile.value
  const target = list(map(file?.yaml?.pipeline).steps).find(step => step.name === name)
  if (!target || !file) return
  const root = sequence.value.findLastIndex(level => level.top && level.file.path === file.path)
  if (root < 0) return
  if (root !== sequence.value.length-1) back(root)
  select(target)
}
function setFile(event: Event) {
  const path = (event.target as HTMLSelectElement).value
  const file = choices.value.find(item => item.path === path)
  if (file) openFile(file)
}
function openBranch(step: Step, branch: Step, label: string) {
  if (!scope.value) return
  const next = registerScope(scope.value.file,branch,labelStep(step)+' · '+label,false)
  sequence.value = [...sequence.value,next]
  selectScope()
}
function openChild(step: Step) {
  if (!activeFile.value) return
  const name = str(step.workflow)
  const definition = map(own(map(activeFile.value.yaml?.workflows),name))
  const destination = findReference(files.value,activeFile.value.path,definition.scenario)
  if (!destination || !isScenario(destination)) {
    feedback('Импортируйте YAML подпроцесса и проверьте ссылку workflows.',true)
    return
  }
  openFile(destination,true)
}
function back(index: number) {
  sequence.value = sequence.value.slice(0,index+1)
  selectScope()
}
function toggle(step: Step) {
  const id = idFor(step)
  if (expanded.has(id)) {
    expanded.delete(id)
    if (selection.value?.owner && idFor(selection.value.owner) === id) select(step)
  } else {
    expanded.add(id)
    select(step)
  }
  nextTick(() => graph.value?.fit())
}
function setField(target: YamlMap, key: string, value: unknown, file=activeFile.value) {
  if (value === undefined || value === '') delete target[key]
  else target[key] = value
  mark(file)
}
function setWorkflow(step: Step, name: string) {
  const file = activeFile.value
  if (!file?.yaml) return
  setField(step,'workflow',name)
  const choice = workflows.value.find(entry => entry.name === name)
  if (choice && !own(map(file.yaml.workflows),name)) {
    const entry = ensureMap(ensureMap(file.yaml,'workflows'),name)
    entry.scenario = choice.path
    entry['task-queue'] = choice.queue
  }
}
function setQueue(step: Step, queue: string) {
  const file = activeFile.value
  const name = str(step.workflow)
  if (!file?.yaml || !name) return
  const definition = own(map(file.yaml.workflows),name)
  if (isMap(definition)) setField(definition,'task-queue',queue,file)
}
function addOperation(spec: ComponentSpec, name: string) {
  if (!spec.plugin || !spec.kind) return
  let catalog = catalogFile()
  if (!catalog) {
    const file = makeFile('java-catalog.yaml','{}\n')
    files.value.push(file)
    catalog = catalogFile()
  }
  if (!catalog) return
  const key = name+'@1'
  const definition = ensureMap(catalog.data,key)
  Object.assign(definition,{plugin:spec.plugin,kind:spec.kind})
  if (spec.kind === 'http') Object.assign(definition,{method:'GET',url:'/',connection:''})
  if (spec.kind === 'mail') definition.transport = {delivery:'smtp',port:587,security:'starttls'}
  if (spec.kind === 'redis') definition.command = 'get'
  if (spec.kind === 'remap') Object.assign(definition,{input:'ctx.data','source-schema':'','target-schema':'',fields:{}})
  if (catalog.bindings === catalog.file.yaml?.bindings) {
    Object.defineProperty(catalog.bindings,name,{ value:key,writable:true,enumerable:true,configurable:true })
  }
  mark(catalog.file)
}
function uniqueAlias(stem: string) {
  const used = new Set(bindingNames.value)
  for (const scoped of pending.values()) for (const step of scoped) if (str(step.activity)) used.add(str(step.activity))
  if (!used.has(stem)) return stem
  let index = 2
  while (used.has(stem+index)) index++
  return stem+index
}
function uniqueName(stem: string) {
  const used = new Set([...nodes.value,...drafts.value].map(step => str(step.name)))
  if (!used.has(stem)) return stem
  let index = 2
  while (used.has(stem+'_'+index)) index++
  return stem+'_'+index
}
function newStep(spec: ComponentSpec, member=false): Step {
  if (spec.type === 'sequential' && spec.activity) {
    const activity = uniqueAlias(spec.activity)
    addOperation(spec,activity)
    return member ? {activity} : {name:uniqueName(spec.key),type:'sequential',activity}
  }
  const step: Step = {name:uniqueName(spec.key),type:spec.type}
  if (spec.type === 'parallel') step.activities = []
  if (spec.type === 'iterator') Object.assign(step,{items:'ctx.data.items',collect:'ctx.item',steps:[]})
  if (spec.type === 'conditional') Object.assign(step,{condition:'on_choice',source:'ctx.data.status',branches:[{case:'success',steps:[]}],default:{steps:[]}})
  if (spec.type === 'wait') Object.assign(step,{signals:['external_event'],timeout:'2h'})
  return step
}
function registerActivity(step: Step) {
  const root = activeFile.value?.yaml
  const name = str(step.activity)
  if (!root || !name) return
  ensureMap(ensureMap(root,'activities'),name)
}
function editSelected(key: string,value: unknown) {
  if (!selection.value) return
  const step = selection.value.step
  setField(step,key,value)
  if (key === 'activity' && (selection.value.owner ? nodes.value.includes(selection.value.owner) : nodes.value.includes(step)))
    registerActivity(step)
}
function insertAt(index: number, step: Step) {
  if (!scope.value) return
  ensureList(scope.value.container,'steps').splice(index,0,step)
  if (stepType(step) === 'sequential') registerActivity(step)
  if (stepType(step) === 'parallel') for (const member of list(step.activities)) registerActivity(member)
  mark()
}
function addComponent(key: string, point?: Point, groupId?: string, afterId?: string) {
  const spec = components.find(item => item.key === key)
  if (!spec || !scope.value) return
  const group = groupId ? [...nodes.value,...drafts.value].find(step => idFor(step) === groupId) : undefined
  const anchor = afterId ? nodes.value.findIndex(step => idFor(step) === afterId) : -1
  menu.value = undefined
  if (group && spec.type !== 'sequential') {
    feedback('Параллельный блок принимает компоненты «Интеграции» и «Данные».',true)
    return
  }
  if (spec.type === 'goto' && insideIterator.value) {
    feedback('Переход из тела итератора недоступен.',true)
    return
  }
  if (spec.type === 'wait' && !scope.value.top) {
    feedback('Ожидание сигнала добавляется на верхнем уровне сценария.',true)
    return
  }
  const step = newStep(spec,Boolean(group))
  if (group) {
    ensureList(group,'activities').push(step)
    expanded.add(idFor(group))
    select(step,group)
    if (nodes.value.includes(group)) { registerActivity(step); mark() }
    feedback('Activity добавлена в параллельный блок.')
    nextTick(() => graph.value?.fit())
  } else if (anchor >= 0 || !nodes.value.length) {
    insertAt(anchor+1,step)
    select(step)
    feedback('Шаг добавлен в сценарий.')
    nextTick(() => graph.value?.fit())
  } else {
    const position = point ?? graph.value?.panelPoint() ?? {x:150,y:190}
    layout.value.set(idFor(step),{x:position.x-100,y:position.y-41})
    pending.set(scope.value.id,[...drafts.value,step])
    select(step)
    feedback('Соедините узел с последовательностью через порты.')
  }
}
function paletteClick(key: string) {
  const current = selection.value?.owner ?? selection.value?.step
  const spec = components.find(item => item.key === key)
  const target = current && stepType(current) === 'parallel' && spec?.type === 'sequential' ? idFor(current) : undefined
  addComponent(key,undefined,target)
}
function startPaletteDrag(event: DragEvent,key: string) {
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(componentDrag,key)
  menu.value = undefined
}
function connect(from: string,to: string,sides: Anchors) {
  if (!scope.value || from === to) return
  const first = nodes.value.findIndex(step => idFor(step) === from)
  const second = nodes.value.findIndex(step => idFor(step) === to)
  if (first >= 0 && second === first+1) {
    anchors.set(from+'|'+to,sides)
    feedback('Якоря связи обновлены.')
    return
  }
  const draft = drafts.value.find(step => idFor(step) === (first >= 0 ? to : from))
  if (!draft || (first < 0 && second < 0)) {
    feedback('Соедините свободный узел с шагом последовательности.',true)
    return
  }
  const index = first >= 0 ? first+1 : second
  insertAt(index,draft)
  pending.set(scope.value.id,drafts.value.filter(step => step !== draft))
  anchors.set(from+'|'+to,sides)
  select(draft)
  feedback('Связь сохранена.')
}
function nest(memberId: string, groupId: string) {
  if (!scope.value) return
  const member = drafts.value.find(step => idFor(step) === memberId)
  const group = [...nodes.value,...drafts.value].find(step => idFor(step) === groupId)
  if (!member || !group || stepType(member) !== 'sequential') {
    feedback('В контейнер можно перенести свободную Activity.',true)
    return
  }
  delete member.name
  delete member.type
  ensureList(group,'activities').push(member)
  pending.set(scope.value.id,drafts.value.filter(item => item !== member))
  layout.value.delete(memberId)
  expanded.add(groupId)
  select(member,group)
  if (nodes.value.includes(group)) { registerActivity(member); mark() }
  feedback('Activity перенесена в параллельный блок.')
  nextTick(() => graph.value?.fit())
}
function reorder(memberOwner: string,memberId: string, beforeId: string) {
  const group = [...nodes.value,...drafts.value].find(step => idFor(step) === memberOwner)
  if (!group || memberId === beforeId) return
  const items = stepList(group,'activities')
  const oldPosition = items.findIndex(item => isMap(item) && idFor(item) === memberId)
  const target = items.findIndex(item => isMap(item) && idFor(item) === beforeId)
  if (oldPosition < 0 || target < 0) return
  const [member] = items.splice(oldPosition,1)
  if (member) items.splice(target,0,member)
  if (nodes.value.includes(group)) mark()
}
function removeSelection() {
  const selected = selection.value
  if (!selected || !scope.value) return
  const id = idFor(selected.step)
  if (!selected.owner && (branches(selected.step).some(branch => !!list(branch.data.steps).length) ||
      list(selected.step.activities).length) && !window.confirm('Удалить шаг вместе с его содержимым?')) return
  const items = selected.owner ? stepList(selected.owner,'activities') : stepList(scope.value.container,'steps')
  const index = items.findIndex(item => isMap(item) && idFor(item) === id)
  if (index >= 0) {
    items.splice(index,1)
    mark()
  } else pending.set(scope.value.id,drafts.value.filter(item => idFor(item) !== id))
  layout.value.delete(id)
  select(selected.owner ?? null)
}
function updateOperation(key: string, value: unknown) {
  const entry = selection.value ? activeCatalogEntry(selection.value.step) : undefined
  const file = catalogFile()?.file
  if (entry && file) setField(entry.data,key,value,file)
}
function relativeScript(path: string): string | undefined {
  const direct = findReference(files.value,'catalog.yaml',path)
  const catalog = catalogFile()?.file
  const resource = direct ?? (catalog ? findReference(files.value,catalog.path,path) : undefined)
  return resource ? asText(resource) : undefined
}
function editMailTemplate(change: {path: string; content?: string}) {
  const entry = selection.value ? activeCatalogEntry(selection.value.step) : undefined
  if (entry?.data.kind !== 'mail') return
  try {
    if (!change.path) {
      const file = newMailTemplate(files.value,entry.version)
      files.value.push(file)
      mark(files.value.at(-1))
      updateOperation('message-transform',file.path)
      return
    }
    const normalized = mailTemplatePath(change.path)
    const file = makeFile(normalized,change.content ?? '')
    files.value = mergeFiles(files.value,[file])
    mark(files.value.find(item => item.path === normalized))
    updateOperation('message-transform',normalized)
  } catch (error) {
    reportSave(error instanceof Error ? error.message : String(error),true)
  }
}
const activityContracts = useActivityContracts()

function validation(): string[] {
  const result = validateWorkspace(files.value)
  if (!choices.value.length) result.push('Добавьте хотя бы один YAML-сценарий.')
  for (const [reference,operation] of Object.entries(definitions.value)) {
    const definition = map(operation)
    for (const issue of activityConfigurationIssues(definition)) result.push(reference+' · '+issue)
    for (const issue of contractIssues(activityContracts.value,definition))
      result.push(reference+' · '+issue.path+' · '+issue.message)
    if (definition.kind === 'mail' && str(definition['message-transform']) &&
        relativeScript(str(definition['message-transform'])) === undefined)
      result.push(reference+' · добавьте файл шаблона письма в комплект')
    if (definition.kind !== 'remap') continue
    for (const key of ['source-schema','target-schema']) {
      const name = str(definition[key])
      if (!name || own(schemaDefinitions.value,name) === undefined)
        result.push(reference+' · укажите '+key+' из комплекта')
    }
  }
  const disconnected = [...pending.values()].reduce((count,steps) => count+steps.length,0)
  if (disconnected) result.push('Свободные узлы на полотне: '+disconnected+'. Подключите или удалите их перед экспортом.')
  return result
}
function showDialog(mode: 'yaml'|'issues'|'new') {
  modalMode.value = mode
  nextTick(() => { if (!modal.value?.open) modal.value?.showModal() })
}
function check() {
  issues.value = validation()
  checked.value = true
  if (issues.value.length) showDialog('issues')
  else feedback('Структура YAML проверена.')
}
async function importFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const batch = Array.from(input.files ?? [])
  input.value = ''
  if (!batch.length) return
  try {
    if (batch.reduce((size,file) => size+file.size,0) > maxWorkspaceBytes) throw new Error('Размер комплекта превышает 24 МБ')
    const imported: WorkspaceFile[] = []
    for (const file of batch) {
      const path = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name
      const bytes = new Uint8Array(await file.arrayBuffer())
      imported.push(...(/\.zip$/i.test(path) ? importZip(bytes) : [makeFile(path,bytes)]))
    }
    const entry = imported.find(isScenario)
    if (entry) {
      const workspace = mergeFiles([],imported)
      if (!confirmReplaceWorkspace()) return
      openWorkspace(workspace,entry,'Импорт · черновик')
      hasUnsavedImports.value = true
      feedback('Сохраните импортированный комплект через реестр сценариев.')
      return
    }
    if (!activeFile.value) throw new Error('В комплекте нужен YAML с pipeline.steps.')
    const additions = new Set(imported.map(file => file.path))
    if (files.value.some(file => additions.has(file.path) && isScenario(file))) {
      throw new Error('Для замены сценария импортируйте YAML с pipeline.steps.')
    }
    if (files.value.some(file => file.dirty && additions.has(file.path)) &&
        !window.confirm('Заменить ресурсы с несохранёнными изменениями?')) return
    const merged = mergeFiles(files.value,imported)
    files.value = merged
    hasUnsavedImports.value = true
    checked.value = false
    feedback('Импортировано ресурсов: '+imported.length+'.')
  } catch (error) {
    feedback(error instanceof Error ? error.message : String(error),true)
  }
}
function managedBundle() {
  if (inspector.value?.hasInvalidInput()) throw new Error('Исправьте ошибки в полях YAML перед сохранением.')
  if ([...pending.values()].some(steps => steps.length)) throw new Error('Подключите или удалите свободные узлы перед сохранением версии.')
  const generation = workspaceGeneration
  const snapshot = files.value.map(file => ({file,bytes:fileBytes(file)}))
  return {
    bytes:exportZip(snapshot.map(({file,bytes}) => ({...file,bytes,dirty:false}))),
    markSaved() {
      if (workspaceGeneration !== generation) return false
      const current = new Set(files.value)
      for (const {file,bytes} of snapshot) {
        if (!current.delete(file)) continue
        const currentBytes = fileBytes(file)
        if (currentBytes.length !== bytes.length || !currentBytes.every((value,index) => value === bytes[index])) continue
        file.bytes = bytes
        file.dirty = false
      }
      if (!current.size) hasUnsavedImports.value = false
      return true
    },
  }
}
function hasChanges() {
  return hasUnsavedImports.value || files.value.some(file => file.dirty)
    || [...pending.values()].some(steps => steps.length)
}
function confirmReplaceWorkspace() {
  return !hasChanges() || window.confirm('Заменить рабочий комплект? Несохранённые правки будут потеряны.')
}
function openWorkspace(workspace: WorkspaceFile[], entry: WorkspaceFile, source: string) {
  pending.clear()
  layouts.clear()
  anchors.clear()
  expanded.clear()
  workspaceGeneration++
  managedScenario.value = undefined
  saveStatus.value = undefined
  workspaceEntry.value = entry.path
  files.value = workspace
  sourceLabel.value = source
  hasUnsavedImports.value = false
  checked.value = false
  openFile(reactive(entry))
}
function databaseLabel(name: string, version: number) {
  return 'БД · '+name+' · v'+version
}
function savedManaged(revision: ScenarioRevisionRef) {
  managedScenario.value = revision
  sourceLabel.value = databaseLabel(revision.name,revision.version)
}
function reportSave(message: string, error = false) {
  saveStatus.value = {message,error}
  feedback(message,error)
}
async function saveInDatabase() {
  if (saving.value || !registry.value || !workspaceEntry.value) return
  const active = document.activeElement
  if (active instanceof HTMLElement && active.matches('input,textarea,select') && active.closest('.inspector-window')) active.blur()
  await nextTick()
  if (saving.value || !registry.value || !workspaceEntry.value) return
  if (inspector.value?.hasInvalidInput()) {
    reportSave('Исправьте ошибки в полях YAML перед сохранением.',true)
    return
  }
  if (managedScenario.value && !hasChanges()) {
    reportSave('Изменений для сохранения нет.')
    return
  }
  saveStatus.value = undefined
  saving.value = true
  const generation = workspaceGeneration
  try {
    const {result,active} = await registry.value.saveWorkspace(managedScenario.value)
    if (active) reportSave('Сохранено в БД · '+result.name+' · v'+result.version+(hasChanges() ? '. Есть более поздние правки.' : '.'))
  } catch (error) {
    if (generation === workspaceGeneration) reportSave(error instanceof Error ? error.message : String(error),true)
  } finally { saving.value = false }
}
function loadManaged(archive: Uint8Array, revision: ScenarioRevisionRef) {
  try {
    const imported = importZip(archive)
    const file = imported.find(item => item.path === revision.entry && isScenario(item))
    if (!file) throw new Error('В загруженной версии отсутствует сценарий точки входа.')
    if (!confirmReplaceWorkspace()) return
    openWorkspace(imported,file,databaseLabel(revision.name,revision.version))
    managedScenario.value = revision
    feedback('Версия из БД загружена.')
  } catch (error) {
    feedback(error instanceof Error ? error.message : String(error),true)
  }
}
async function exportWorkerPackage() {
  exportMenu.value?.removeAttribute('open')
  const saved = managedScenario.value
  const entry = activeFile.value?.path
  if (!saved || !entry || !registry.value) {
    feedback('Сохраните сценарий в БД перед экспортом ZIP.',true)
    return
  }
  if (exportingWorker.value) return
  exportingWorker.value = true
  try {
    await registry.value.downloadWorkerPackage(saved.id,saved.version,entry)
    feedback('ZIP для worker · '+entry+' · v'+saved.version)
  } catch (error) {
    feedback(error instanceof Error ? error.message : String(error),true)
  } finally { exportingWorker.value = false }
}
function download(mode: 'file'|'zip') {
  exportMenu.value?.removeAttribute('open')
  if (!activeFile.value) return
  if ([...pending.values()].some(steps => steps.length)) {
    check()
    return
  }
  try {
    const data = mode === 'zip' ? exportZip(files.value) : fileBytes(activeFile.value)
    const copy = new Uint8Array(data)
    const blob = new Blob([copy.buffer],{type:mode === 'zip' ? 'application/zip' : 'application/yaml'})
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = mode === 'zip' ? 'scenario-bundle.zip' : (activeFile.value.path.split('/').at(-1) || 'scenario.yaml')
    link.click()
    setTimeout(() => URL.revokeObjectURL(url),1000)
    feedback(mode === 'zip' ? 'Комплект выгружен.' : 'YAML выгружен.')
  } catch (error) {
    feedback(error instanceof Error ? error.message : String(error),true)
  }
}
function addScenario() {
  const name = newName.value.trim()
  const path = newPath.value.trim()
  if (!name || !/^[A-Za-z0-9_-]+\.ya?ml$/i.test(path)) {
    feedback('Укажите имя workflow и имя файла с расширением .yaml.',true)
    return
  }
  if (files.value.some(file => file.path === path)) {
    feedback('Файл с таким именем уже существует.',true)
    return
  }
  const file = makeFile(path,'{}\n')
  file.yaml = {version:'2.0',pipeline:{ name,steps:[] }}
  file.dirty = true
  if (!workspaceEntry.value) {
    workspaceGeneration++
    workspaceEntry.value = path
    sourceLabel.value = 'Новый черновик'
  }
  files.value.push(file)
  openFile(file)
  modal.value?.close()
  newName.value = ''
  newPath.value = ''
  checked.value = false
}
function flipTheme() {
  theme.value = theme.value === 'mocha' ? 'latte' : 'mocha'
  localStorage.setItem('scenario-editor-theme',theme.value)
}

function openIterator(step: Step) {
  openBranch(step,step,'Тело итератора')
}
onMounted(() => {
  if (localStorage.getItem('scenario-editor-theme') === 'latte') theme.value = 'latte'
  registry.value?.show()
})
</script>

<template>
  <main class="editor" :data-theme="theme" @keydown.esc="menu = undefined">
    <header class="app-header">
      <div class="app-brand">
        <span class="brand-mark"><Workflow :size="24" /></span>
        <div><h1>Редактор сценариев</h1><p>Temporal · YAML DSL</p></div>
      </div>
      <div class="header-actions">
        <button class="icon-button theme-button" :aria-label="theme === 'mocha' ? 'Тема Latte' : 'Тема Mocha'" @click="flipTheme">
          <Sun v-if="theme === 'mocha'" :size="17" /><Moon v-else :size="17" />
        </button>
        <button class="button" @click="connectionSettings?.show()"><Settings2 :size="16" /> Каталог сервисов</button>
        <button class="button" @click="registry?.show(managedScenario?.id)"><Database :size="16" /> Сценарии</button>
        <button class="button" @click="showDialog('new')"><FilePlus2 :size="16" /> Новый</button>
        <button class="button" @click="fileInput?.click()"><Upload :size="16" /> Импорт</button>
        <button class="icon-button" aria-label="Импорт папки" title="Импорт папки" @click="directoryInput?.click()"><FolderOpen :size="17" /></button>
        <details ref="exportMenu" class="export-menu">
          <summary class="button primary"><Download :size="16" /> Экспорт <ChevronDown :size="14" /></summary>
          <div class="menu-popover">
            <button @click="download('file')"><FileCode2 :size="16" /> Сценарий YAML</button>
            <button @click="download('zip')"><Archive :size="16" /> Исходный комплект ZIP</button>
            <button :disabled="exportingWorker" @click="exportWorkerPackage"><Workflow :size="16" /> Скачать ZIP для worker</button>
          </div>
        </details>
        <input ref="fileInput" type="file" multiple accept=".yaml,.yml,.jslt,.json,.zip,.desc" hidden @change="importFiles">
        <input ref="directoryInput" type="file" multiple webkitdirectory hidden @change="importFiles">
      </div>
    </header>

    <section class="component-ribbon" aria-label="Лента компонентов">
      <div v-for="group of palette" :key="group.label" class="ribbon-group" role="group" :aria-label="group.label">
        <span class="ribbon-label">{{ group.label }}</span>
        <div class="ribbon-items">
          <button
            v-for="item of group.items" :key="item.key" draggable="true"
            :data-component="item.key" :class="'ribbon-'+item.key"
            @dragstart="startPaletteDrag($event,item.key)" @click="paletteClick(item.key)"
          >
            <span class="ribbon-icon"><component :is="specIcon(item.key)" :size="19" /></span>
            {{ item.label }}
          </button>
        </div>
      </div>
    </section>

    <section v-if="scope" class="workspace" aria-label="Рабочая область">
      <header class="workspace-bar">
        <div class="workspace-path">
          <FileCode2 :size="17" class="path-icon" />
          <select class="file-picker" aria-label="Сценарий" :value="activeFile?.path" @change="setFile">
            <option v-for="file of choices" :key="file.path" :value="file.path">{{ file.path }}</option>
          </select>
          <span v-if="scope.file.dirty" class="dirty-indicator" aria-label="Изменён" title="Изменён"></span>
          <nav v-if="sequence.length > 1" class="breadcrumbs" aria-label="Вложенность">
            <template v-for="(level,index) of sequence" :key="level.id+'|'+index">
              <span v-if="index" aria-hidden="true">/</span>
              <button v-if="index < sequence.length-1" @click="back(index)">{{ level.label }}</button>
              <strong v-else>{{ level.label }}</strong>
            </template>
          </nav>
        </div>
        <div class="workspace-actions">
          <button class="button compact primary" :disabled="saving" @click="saveInDatabase">
            <Save :size="15" /> {{ saving ? 'Сохранение…' : 'Сохранить в БД' }}
          </button>
          <button ref="propertiesButton" class="button compact" :disabled="!selection" @click="showInspector(true)">
            <Settings2 :size="15" /> Свойства узла
          </button>
          <button class="button compact" @click="showDialog('yaml')"><FileCode2 :size="15" /> YAML</button>
          <button class="button compact check" @click="check"><Check :size="15" /> Проверить</button>
        </div>
      </header>

      <div class="editor-body">
        <div class="canvas-shell" @click.self="menu = undefined">
          <GraphCanvas
            :key="scope.id" ref="graph" :nodes="nodes" :top="scope.top" :drafts="drafts" :positions="layout" :anchors="anchors"
            :expanded="expanded" :selected="selectedId" :id-for="idFor" :kind-of="kindOf"
            @select="selectOnGraph" @edit="editOnGraph" @expand="toggle" @branch="openBranch" @subflow="openChild" @iterator="openIterator"
            @connect="connect" @palette="addComponent" @nest="nest" @reorder="reorder"
            @insert="(after, point) => menu = {after,x:point.x,y:point.y}"
          />
          <div v-if="menu" class="insert-menu" role="group" aria-label="Вставить компонент">
            <div class="menu-heading"><strong>Вставить компонент</strong><button class="icon-button" aria-label="Закрыть" @click="menu = undefined"><X :size="15" /></button></div>
            <div class="insert-items">
              <button v-for="item of components" :key="item.key" @click="addComponent(item.key,undefined,undefined,menu.after)">
                <component :is="specIcon(item.key)" :size="16" /> {{ item.label }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <StepInspector
        ref="inspector" :open="inspectorOpen" :selection-id="selectedId ?? ''" :saving="saving" :save-status="saveStatus"
        @close="closeInspector" @save="saveInDatabase"
        :step="selection?.step" :owner="selection?.owner" :operation="selection && activeCatalogEntry(selection.step)"
        :schemas="schemaDefinitions" :connections="connections" :inside-iterator="insideIterator" :goto-targets="gotoTargets" :workflow-options="workflows" :activity-options="bindingNames"
        :activity-settings="selection ? map(own(map(activeFile?.yaml?.activities),str(selection.step.activity))) : {}"
        :activity-contracts="activityContracts" :script-for="relativeScript" @mail-template="editMailTemplate" @catalog="name => connectionSettings?.show(name)"
        @field="editSelected"
        @workflow="name => selection && setWorkflow(selection.step,name)"
        @queue="queue => selection && setQueue(selection.step,queue)"
        @setting="(key,value) => {
          if (selection && activeFile?.yaml && str(selection.step.activity)) {
            setField(ensureMap(ensureMap(activeFile.yaml,'activities'),str(selection.step.activity)),key,value)
          }
        }"
        :previous-outputs="previousOutputs" @contract="attachContract" @operation-field="updateOperation" @change="mark()"
        @member="(member,owner) => { expanded.add(idFor(owner)); select(member,owner); nextTick(() => graph?.fit()) }"
        @branch="openBranch" @open-child="openChild" @open-iterator="openIterator" @goto-step="gotoStep" @remove="removeSelection"
      />

      <footer class="status-bar">
        <div class="status-context"><span>{{ scope.top ? scenarioName(scope.file) : scope.label }}</span><span>{{ sourceLabel }}</span><span>{{ nodes.length }} шагов<span v-if="memberCount"> · {{ memberCount }} Activity в блоках</span></span></div>
        <p v-if="notice" :class="{error: noticeError}" :role="noticeError ? 'alert' : 'status'">{{ notice }}</p>
        <span v-else-if="checked" class="status-checked"><Check :size="14" /> {{ issues.length ? 'Замечаний: '+issues.length : 'Структура проверена' }}</span>
        <span v-else class="status-hint"><CircleHelp :size="14" /> Перетащите компонент на полотно или на связь</span>
      </footer>
    </section>

    <section v-else class="registry-empty">
      <h2>Откройте сценарий</h2>
      <button class="button" @click="registry?.show(managedScenario?.id)"><Database :size="16" /> Открыть из реестра</button>
      <p v-if="noticeError" class="field-error" role="alert">{{ notice }}</p>
    </section>

    <ConnectionSettings ref="connectionSettings" @connections="items => connections = items" />
    <ScenarioRegistry
      ref="registry" :entry="workspaceEntry" :name="workspaceName"
      :bundle="managedBundle" @load="loadManaged" @saved="savedManaged"
    />
    <dialog ref="modal" class="editor-dialog">
      <header class="dialog-header">
        <h2>{{ modalMode === 'yaml' ? activeFile?.path : modalMode === 'issues' ? 'Проверка структуры' : 'Новый сценарий' }}</h2>
        <button class="icon-button" aria-label="Закрыть" @click="modal?.close()"><X :size="18" /></button>
      </header>
      <pre v-if="modalMode === 'yaml'" class="yaml-document">{{ exportTitle }}</pre>
      <ul v-else-if="modalMode === 'issues'" class="issue-list">
        <li v-for="issue of issues" :key="issue">{{ issue }}</li>
      </ul>
      <form v-else class="new-form" @submit.prevent="addScenario">
        <label>Имя workflow <input v-model="newName" required placeholder="OrderWorkflow"></label>
        <label>Имя файла <input v-model="newPath" required placeholder="order.yaml"></label>
        <p v-if="noticeError" role="alert">{{ notice }}</p>
        <button class="button primary" type="submit">Создать</button>
      </form>
    </dialog>
  </main>
</template>
