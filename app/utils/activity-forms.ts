import { makeFile, normalizePath, type ActivityKind, type WorkspaceFile } from './scenario'

export type OperationField = {
  key: string
  label: string
  input: 'text' | 'schema' | 'integer' | 'yaml' | 'map' | 'select' | 'boolean'
  min?: number
  options?: string[]
}

type ActivityForm = {
  label: string
  firstTab: 'step' | 'call' | 'request' | 'transform'
  request?: OperationField[]
  response?: OperationField[]
  execution?: OperationField[]
}

const publishRequest: OperationField[] = [
  {key:'payload',label:'Сообщение',input:'yaml'},
  {key:'event-id',label:'Идентификатор события',input:'text'},
  {key:'headers',label:'Заголовки',input:'map'},
  {key:'message-schema',label:'Схема сообщения',input:'schema'},
]
const resultKey: OperationField = {key:'result-key',label:'Имя результата',input:'text'}

const forms: Record<ActivityKind, ActivityForm> = {
  http: {
    label:'HTTP Activity',firstTab:'call',
    request:[
      {key:'request-schema',label:'Схема запроса',input:'schema'},
      {key:'multipart',label:'Multipart',input:'map'},
    ],
    response:[
      {key:'response-schema',label:'Схема ответа',input:'schema'},
      {key:'response-file',label:'Файл ответа',input:'map'},
    ],
    execution:[
      {key:'request-timeout-seconds',label:'Таймаут запроса, с',input:'integer',min:1},
      {key:'retry-statuses',label:'HTTP-статусы для повтора',input:'yaml'},
    ],
  },
  grpc: {
    label:'gRPC Activity',firstTab:'call',
    request:[
      {key:'request',label:'Запрос protobuf',input:'yaml'},
      {key:'request-schema',label:'Схема запроса',input:'schema'},
    ],
    response:[{key:'response-schema',label:'Схема ответа',input:'schema'},resultKey],
    execution:[{key:'deadline-ms',label:'Deadline, мс',input:'integer',min:1}],
  },
  'kafka.publish': {
    label:'Публикация в Kafka',firstTab:'call',
    request:[...publishRequest,{key:'key',label:'Ключ сообщения',input:'yaml'}],
    response:[resultKey],
    execution:[{key:'publish-timeout-ms',label:'Таймаут публикации, мс',input:'integer',min:1000}],
  },
  'nats.publish': {
    label:'Публикация в NATS',firstTab:'call',
    request:publishRequest,response:[resultKey],
    execution:[{key:'publish-timeout-ms',label:'Таймаут публикации, мс',input:'integer',min:1}],
  },
  'rabbitmq.publish': {
    label:'Публикация в RabbitMQ',firstTab:'call',
    request:[
      {key:'exchange',label:'Exchange (пусто — default exchange)',input:'text'},
      {key:'routing-key',label:'Routing key',input:'text'},
      {key:'persistent',label:'Запись сообщения на диск',input:'boolean'},
      ...publishRequest,
    ],
    response:[resultKey],
    execution:[{key:'publish-timeout-ms',label:'Ожидание подтверждения, мс',input:'integer',min:1}],
  },
  redis: {
    label:'Redis',firstTab:'call',
    request:[
      {key:'command',label:'Операция',input:'select',options:['get','set']},
      {key:'key',label:'Ключ',input:'text'},
      {key:'format',label:'Формат значения',input:'select',options:['json','text']},
      {key:'value',label:'Значение (литерал или ctx.*)',input:'yaml'},
      {key:'ttl-seconds',label:'TTL, с (0 — без срока)',input:'integer',min:0},
    ],
    response:[resultKey],
  },
  mail: {label:'Почтовая активность',firstTab:'request'},
  remap: {label:'Ремапер',firstTab:'transform'},
}

export function activityFormFor(kind: string) {
  return Object.hasOwn(forms,kind) ? forms[kind as ActivityKind] : undefined
}

const mailStarter = '{\n  "subject": "",\n  "text": "",\n  "attachments": []\n}\n'

export function newMailTemplate(files: WorkspaceFile[], reference: string) {
  const name = reference.toLowerCase().replace(/@.*$/,'').replace(/[^a-z0-9_-]+/g,'-') || 'mail'
  let path = 'mappings/'+name+'.jslt'
  for (let index = 2; files.some(file => file.path === path); index++) {
    path = 'mappings/'+name+'-'+index+'.jslt'
  }
  return makeFile(path,mailStarter)
}

export function mailTemplatePath(path: string) {
  const normalized = normalizePath(path.trim())
  if (!normalized.endsWith('.jslt')) throw new Error('Шаблон письма должен быть файлом .jslt.')
  return normalized
}
