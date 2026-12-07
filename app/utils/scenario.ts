import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { parseDocument, stringify } from 'yaml'

export type YamlMap = Record<string, unknown>
export type Step = YamlMap
export type Side = 'top' | 'right' | 'bottom' | 'left'
export type Point = { x: number; y: number }
export type Anchors = { from: Side; to: Side }

export type ScenarioRevisionRef = {id:string; entry:string; name:string; version:number}
export type ScenarioSnapshot = {bytes:Uint8Array; markSaved: () => boolean}

export interface WorkspaceFile {
  path: string
  bytes: Uint8Array
  yaml?: YamlMap
  dirty: boolean
}

export type ActivityKind = 'http' | 'grpc' | 'kafka.publish' | 'nats.publish' | 'rabbitmq.publish' | 'redis' | 'mail' | 'remap'

export interface ComponentSpec {
  key: string
  label: string
  type: string
  activity?: string
  plugin?: string
  kind?: ActivityKind
}

export const palette = [
  {
    label: 'Интеграции',
    items: [
      { key: 'http', label: 'HTTP', type: 'sequential', activity: 'HttpRequest', plugin: 'activity-http', kind: 'http' },
      { key: 'grpc', label: 'gRPC', type: 'sequential', activity: 'GrpcRequest', plugin: 'activity-grpc', kind: 'grpc' },
      { key: 'kafka', label: 'Kafka', type: 'sequential', activity: 'PublishKafka', plugin: 'activity-kafka', kind: 'kafka.publish' },
      { key: 'nats', label: 'NATS', type: 'sequential', activity: 'PublishNats', plugin: 'activity-nats', kind: 'nats.publish' },
      { key: 'rabbitmq', label: 'RabbitMQ', type: 'sequential', activity: 'PublishRabbitMq', plugin: 'activity-rabbitmq', kind: 'rabbitmq.publish' },
      { key: 'redis', label: 'Redis', type: 'sequential', activity: 'RedisCache', plugin: 'activity-redis', kind: 'redis' },
      { key: 'mail', label: 'Почта', type: 'sequential', activity: 'SendMail', plugin: 'activity-mail', kind: 'mail' },
    ],
  },
  {
    label: 'Данные',
    items: [{ key: 'remap', label: 'Ремапер', type: 'sequential', activity: 'RemapFields', plugin: 'activity-remap', kind: 'remap' }],
  },
  {
    label: 'Управление',
    items: [
      { key: 'subflow', label: 'Подпроцесс', type: 'subflow' },
      { key: 'wait', label: 'Ожидание', type: 'wait' },
      { key: 'conditional', label: 'Условие', type: 'conditional' },
      { key: 'parallel', label: 'Параллельно', type: 'parallel' },
      { key: 'iterator', label: 'Итератор', type: 'iterator' },
      { key: 'goto', label: 'Goto', type: 'goto' },
    ],
  },
] satisfies { label: string; items: ComponentSpec[] }[]

export const components: ComponentSpec[] = palette.flatMap(group => Array.from<ComponentSpec>(group.items))
export const componentDrag = 'application/x-scenario-component'
export const maxWorkspaceBytes = 24 * 1024 * 1024
const maxFiles = 256

export const isMap = (value: unknown): value is YamlMap =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))
export const map = (value: unknown): YamlMap => isMap(value) ? value : {}
export const list = (value: unknown): Step[] => Array.isArray(value) ? value.filter(isMap) : []
export const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback
export const own = (object: YamlMap, key: string) => Object.hasOwn(object, key) ? object[key] : undefined

export function parseValue(source: string): unknown {
  const document = parseDocument(source, { uniqueKeys: true, version: '1.2' })
  if (document.errors.length) throw new Error(document.errors.map(error => error.message).join('\n'))
  const value: unknown = document.toJS({ maxAliasCount: 50 })
  const ancestors = new Set<object>()
  function inspect(item: unknown, depth: number) {
    if (!item || typeof item !== 'object') return
    if (depth > 120 || ancestors.has(item)) throw new Error('Циклическая или слишком глубокая вложенность YAML.')
    ancestors.add(item)
    for (const child of Object.values(item)) inspect(child,depth+1)
    ancestors.delete(item)
  }
  inspect(value,0)
  return value
}

export function yamlText(value: unknown): string {
  if (value === undefined) return ''
  return stringify(value, { lineWidth: 0, aliasDuplicateObjects: false })
}

export function normalizePath(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) ||
      normalized.split('/').some(part => !part || part === '..' || part === '.' || /[\x00-\x1f]/.test(part))) {
    throw new Error('Недопустимый путь в комплекте: ' + path)
  }
  return normalized
}

export function makeFile(path: string, bytes: Uint8Array | string): WorkspaceFile {
  const normalized = normalizePath(path)
  const content = typeof bytes === 'string' ? strToU8(bytes) : bytes
  if (!/\.ya?ml$/i.test(normalized)) return { path: normalized, bytes: content, dirty: false }
  try {
    const value = parseValue(strFromU8(content))
    return { path: normalized, bytes: content, yaml: isMap(value) ? value : undefined, dirty: false }
  } catch (error) {
    throw new Error(normalized + '\n' + (error instanceof Error ? error.message : String(error)))
  }
}

export function fileBytes(file: WorkspaceFile): Uint8Array {
  return file.dirty && file.yaml ? strToU8(yamlText(file.yaml)) : file.bytes
}

export function asText(file: WorkspaceFile): string {
  return strFromU8(fileBytes(file))
}

export function exportZip(files: WorkspaceFile[]): Uint8Array {
  const entries: Record<string, Uint8Array> = Object.create(null)
  let totalBytes = 0
  for (const file of files) {
    const path = normalizePath(file.path)
    if (Object.hasOwn(entries, path)) throw new Error('Повторяющийся файл: ' + path)
    const bytes = fileBytes(file)
    totalBytes += bytes.length
    if (totalBytes > maxWorkspaceBytes) throw new Error('Размер комплекта превышает 24 МБ')
    entries[path] = bytes
  }
  return zipSync(entries, { level: 6 })
}

export function importZip(bytes: Uint8Array): WorkspaceFile[] {
  if (bytes.length > maxWorkspaceBytes) throw new Error('Размер ZIP превышает 24 МБ')
  let total = 0
  let count = 0
  const paths = new Set<string>()
  const entries = unzipSync(bytes, {
    filter: entry => {
      if (entry.name.endsWith('/')) return false
      const path = normalizePath(entry.name)
      if (paths.has(path)) throw new Error('Повторяющийся файл: ' + path)
      paths.add(path)
      total += entry.originalSize
      count++
      if (total > maxWorkspaceBytes || count > maxFiles) throw new Error('В ZIP превышен лимит файлов или размера')
      return true
    },
  })
  return Object.entries(entries).map(([path, data]) => makeFile(path, data))
}

export function mergeFiles(current: WorkspaceFile[], imported: WorkspaceFile[]): WorkspaceFile[] {
  const additions = new Set<string>()
  for (const file of imported) {
    if (additions.has(file.path)) throw new Error('Повторяющийся файл: ' + file.path)
    additions.add(file.path)
  }
  const files = [...current.filter(file => !additions.has(file.path)), ...imported]
  if (files.length > maxFiles || files.reduce((size, file) => size + file.bytes.length, 0) > maxWorkspaceBytes)
    throw new Error('В комплекте превышен лимит файлов или размера')
  return files
}

export function findReference(files: WorkspaceFile[], parentPath: string, value: unknown): WorkspaceFile | undefined {
  if (typeof value !== 'string' || value.startsWith('/') || value.includes('\\')) return undefined
  const segments = parentPath.split('/').slice(0, -1)
  for (const part of value.split('/')) {
    if (part === '..') {
      if (!segments.length) return undefined
      segments.pop()
    } else if (part && part !== '.') segments.push(part)
  }
  return files.find(file => file.path === segments.join('/'))
}

export function isScenario(file: WorkspaceFile): boolean {
  return Array.isArray(map(file.yaml?.pipeline).steps)
}

export function scenarioName(file: WorkspaceFile): string {
  return str(map(file.yaml?.pipeline).name, file.path)
}

export function stepType(step: Step): string {
  return str(step.type, 'sequential')
}

export function stepName(step: Step): string {
  return str(step.name) || str(step.activity) || str(step.workflow) || stepType(step)
}

const labels: Record<string, string> = {
  get_draft: 'Загрузить черновик',
  payment_policy_workflow: 'Провести оплату',
  process_payment_status: 'Статус оплаты',
  extract_draft_data: 'Извлечь данные',
  materialize_external_entities: 'Сохранить участников',
  resolve_policy_references: 'Связать данные',
  create_policy: 'Записать полис',
  print_policy_workflow: 'Напечатать полис',
  send_obligation_data: 'Создать обязательство',
  get_payment_link: 'Получить ссылку',
  send_to_email: 'Отправить ссылку',
  await_payment_status: 'Дождаться платежа',
  check_payment: 'Сверить платёж',
  get_external_data: 'Получить проекции',
  last_milestone: 'Загрузить и отправить',
  convert_to_pdf: 'Конвертировать PDF',
  print_policy: 'Сформировать DOCX',
  ExtractPDNDataFromDraft: 'Участники',
  ExtractInsuranceObjectDataFromDraft: 'Объекты',
  ExtractPolicyDataFromDraft: 'Данные полиса',
  SendPDNDataToCustomerProfile: 'Сохранить участников',
  SendInsuranceObjectDataToInsurObjectStorage: 'Сохранить объекты',
  UploadFileActivity: 'Загрузить PDF',
  SendEmailNotification: 'Отправить письмо',
}

export const labelStep = (step: Step) => labels[stepName(step)] ?? stepName(step)
export const branchLabel = (value: unknown) => Array.isArray(value) ? value.join(' / ') : String(value ?? 'default')

export function branches(step: Step): { data: Step; label: string }[] {
  const choices = list(step.branches).map(data => ({ data, label: branchLabel(data.case) }))
  if (isMap(step.default)) choices.push({ data: step.default, label: 'default' })
  if (isMap(step.on_error)) choices.push({ data: step.on_error, label: 'on_error' })
  return choices
}

export const branchTarget = (route: Step) => str(route.goto) || str(route.return_to)

export function gotoLinks(steps: Step[]) {
  const named = new Map(steps.filter(step => str(step.name)).map(step => [str(step.name),step]))
  function collect(from: Step, step: Step, labels: string[]): {from:Step; to:Step; name:string; label:string; route:Step}[] {
    if (stepType(step) === 'goto') {
      const name = str(step.target)
      const to = named.get(name)
      return to ? [{from,to,name,label:[...labels,'goto'].join(' / '),route:step}] : []
    }
    return branches(step).flatMap(({data,label}) => {
      const name = stepType(step) === 'conditional' && data !== step.on_error ? branchTarget(data) : ''
      const to = named.get(name)
      const path = [...labels,label]
      return [
        ...(to ? [{from,to,name,label:path.join(' / '),route:data}] : []),
        ...list(data.steps).flatMap(child => collect(from,child,[...path,stepName(child)])),
      ]
    })
  }
  return steps.flatMap(step => collect(step,step,[]))
}

export function stepList(parent: YamlMap, key: string): Step[] {
  return Array.isArray(parent[key]) ? parent[key] as Step[] : []
}

export function ensureList(parent: YamlMap, key: string): Step[] {
  if (!Array.isArray(parent[key])) parent[key] = []
  return parent[key] as Step[]
}

export function ensureMap(parent: YamlMap, key: string): YamlMap {
  if (!Object.hasOwn(parent, key) || !isMap(parent[key]))
    Object.defineProperty(parent, key, { value: {}, writable: true, enumerable: true, configurable: true })
  return parent[key] as YamlMap
}

export function validateWorkspace(files: WorkspaceFile[]): string[] {
  const issues: string[] = []
  for (const file of files.filter(isScenario)) {
    const root = file.yaml!
    const steps = stepList(map(root.pipeline), 'steps')
    const names = new Set<string>()
    for (const step of steps.filter(isMap)) {
      const name = str(step.name)
      if (name && names.has(name)) issues.push(file.path + ' · повторяется имя шага ' + name)
      if (name) names.add(name)
    }

    function inspectSteps(items: Step[], top: boolean, insideIterator = false) {
      for (const step of items) {
        if (!isMap(step)) {
          issues.push(file.path + ' · элемент steps должен быть объектом')
          continue
        }
        const prefix = file.path + ' · ' + stepName(step) + ' · '
        const type = stepType(step)
        if (!['sequential','parallel','conditional','wait','subflow','iterator','goto'].includes(type)) {
          issues.push(prefix + 'тип сохранён в YAML: ' + type)
          continue
        }
        if (type === 'sequential' && !str(step.activity)) issues.push(prefix + 'укажите Activity')
        if (type === 'parallel') {
          const activities = stepList(step, 'activities')
          if (!activities.length) issues.push(prefix + 'добавьте Activity в параллельный блок')
          for (const item of activities) {
            if (!isMap(item) || !str(item.activity)) issues.push(prefix + 'элемент activities должен содержать activity')
          }
        }
        if (type === 'wait') {
          if (!top) issues.push(prefix + 'ожидание поддерживается на верхнем уровне сценария')
          const signals = Array.isArray(step.signals) ? step.signals : []
          if (!signals.length && !str(step.timeout)) issues.push(prefix + 'укажите сигнал или таймаут')
          if (signals.some(signal => !str(signal).trim())) issues.push(prefix + 'укажите непустые имена сигналов')
          if (str(step.timeout) && !/^(?:\d+[ymwdhns])+$/.test(str(step.timeout))) issues.push(prefix + 'проверьте формат таймаута')
        }
        if (type === 'subflow') {
          const name = str(step.workflow)
          const definition = map(own(map(root.workflows), name))
          if (!name || !findReference(files, file.path, definition.scenario)) issues.push(prefix + 'добавьте YAML подпроцесса и ссылку workflows')
          else if (!str(definition['task-queue'])) issues.push(prefix + 'укажите очередь подпроцесса в workflows')
        }
        if (type === 'iterator') {
          if (!str(step.name)) issues.push(prefix + 'укажите имя итератора')
          if (!Array.isArray(step.items) && !/^ctx\..+/.test(str(step.items)))
            issues.push(prefix + 'укажите список или путь к нему через ctx')
          if (!Object.hasOwn(step,'collect')) issues.push(prefix + 'укажите, что собирать из каждой итерации')
          const body = stepList(step,'steps')
          if (!body.length) issues.push(prefix + 'добавьте шаги в тело итератора')
          inspectSteps(body,false,true)
        }
        if (type === 'goto') {
          const name = str(step.target)
          if (insideIterator) issues.push(prefix + 'переход из тела итератора недоступен')
          if (!name || !names.has(name)) issues.push(prefix + 'выберите целевой шаг верхнего уровня')
        }
        for (const branch of branches(step)) {
          const target = branchTarget(branch.data)
          if (target && insideIterator) issues.push(prefix + 'переход из тела итератора недоступен')
          if (target && !names.has(target)) issues.push(prefix + 'переход ведёт к отсутствующему шагу ' + target)
          inspectSteps(stepList(branch.data, 'steps'), false, insideIterator)
        }
      }
    }
    inspectSteps(steps, true)
  }
  return issues
}
