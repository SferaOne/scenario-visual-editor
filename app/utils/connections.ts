import type { ApiContracts } from './openapi'

export type ServiceType = 'http' | 'grpc' | 'kafka' | 'nats' | 'rabbitmq' | 'redis' | 'mail'
export type MethodSettings = Partial<Record<'method' | 'url' | 'descriptor-set' | 'service' | 'topic' | 'subject' | 'mode', string>>
export type ConnectionSettings = Record<string, string | boolean | number>
export type ServiceMethod = { name: string; settings: MethodSettings & { contracts?: ApiContracts } }
export type Connection = {
  name: string
  type: ServiceType | 'other'
  base_url?: string
  overridden: boolean
  settings?: ConnectionSettings
  methods?: ServiceMethod[]
}
export type ConnectionListing = { connections: Connection[]; writable: boolean; settings_token_required?: boolean }

export type CatalogField = {
  name: string
  label: string
  required?: boolean
  type?: 'checkbox' | 'number' | 'password'
  min?: number
  max?: number
  pattern?: string
  options?: string[]
}

export const httpMethods = ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS']
export const serviceTypes: Record<ServiceType, { label: string; connection: CatalogField[]; method: CatalogField[] }> = {
  http: {
    label: 'HTTP',
    connection: [
      {name:'base-url',label:'Базовый URL',required:true},
      {name:'bearer-token-env',label:'Ссылка на секрет Bearer'},
      {name:'api-key-env',label:'Ссылка на секрет X-API-Key',pattern:'[A-Za-z_][A-Za-z0-9_]*'},
      {name:'connect-timeout-seconds',label:'Таймаут подключения, с',type:'number',max:2147483647},
    ],
    method: [
      {name:'method',label:'HTTP-метод',options:httpMethods,required:true},
      {name:'url',label:'Путь, например /api/parties/{id}',required:true},
    ],
  },
  grpc: {
    label: 'gRPC',
    connection: [
      {name:'target',label:'Адрес gRPC (target)',required:true},
      {name:'plaintext',label:'Соединение без TLS',type:'checkbox'},
    ],
    method: [
      {name:'descriptor-set',label:'Файл protobuf-дескриптора в комплекте',required:true},
      {name:'service',label:'Полное имя protobuf-сервиса',required:true},
      {name:'method',label:'Имя RPC-метода',required:true},
    ],
  },
  kafka: {
    label: 'Kafka',
    connection: [
      {name:'bootstrap-servers',label:'Адреса брокеров через запятую',required:true},
      {name:'security-protocol',label:'Протокол безопасности',options:['PLAINTEXT','SSL','SASL_PLAINTEXT','SASL_SSL']},
      {name:'client-id',label:'Идентификатор Kafka Producer'},
      {name:'compression-type',label:'Сжатие',options:['none','gzip','snappy','lz4','zstd']},
      {name:'sasl-mechanism',label:'Механизм SASL'},
      {name:'sasl-jaas-env',label:'Переменная окружения с JAAS',pattern:'[A-Za-z_][A-Za-z0-9_]*'},
      {name:'ssl-truststore-location',label:'Путь к truststore на worker'},
      {name:'ssl-truststore-type',label:'Тип truststore',options:['JKS','PKCS12','PEM']},
      {name:'ssl-truststore-password-env',label:'Переменная пароля truststore',pattern:'[A-Za-z_][A-Za-z0-9_]*'},
    ],
    method: [{name:'topic',label:'Топик публикации',required:true}],
  },
  nats: {
    label: 'NATS',
    connection: [
      {name:'servers',label:'Адреса NATS через запятую',required:true},
      {name:'token-env',label:'Переменная окружения NATS'},
      {name:'connect-timeout-seconds',label:'Таймаут подключения, с',type:'number',max:2147483647},
    ],
    method: [
      {name:'subject',label:'Subject публикации',required:true},
      {name:'mode',label:'Режим публикации',options:['jetstream','core']},
    ],
  },
  rabbitmq: {
    label: 'RabbitMQ',
    connection: [
      {name:'host',label:'Хост RabbitMQ',required:true},
      {name:'port',label:'AMQP-порт',type:'number',max:65535},
      {name:'virtual-host',label:'Виртуальный хост (vhost)'},
      {name:'heartbeat-seconds',label:'Heartbeat, с (0 — отключён)',type:'number',min:0,max:65535},
      {name:'tls',label:'TLS',type:'checkbox'},
      {name:'connect-timeout-ms',label:'Таймаут подключения, мс',type:'number',max:2147483647},
      {name:'username-env',label:'Переменная окружения логина'},
      {name:'password-env',label:'Переменная окружения пароля'},
    ],
    method: [],
  },
  redis: {
    label: 'Redis',
    connection: [
      {name:'servers',label:'Узлы Redis (host:port через запятую)',required:true},
      {name:'redis-mode',label:'Топология',options:['standalone','cluster']},
      {name:'database',label:'База Redis',type:'number',min:0},
      {name:'tls',label:'TLS',type:'checkbox'},
      {name:'timeout-ms',label:'Таймаут, мс',type:'number',max:2147483647},
      {name:'username-env',label:'Переменная окружения пользователя ACL'},
      {name:'password-env',label:'Переменная окружения пароля'},
    ],
    method: [],
  },
  mail: {
    label: 'Почта',
    connection: [
      {name:'delivery',label:'Способ доставки',options:['smtp','file'],required:true},
      {name:'account',label:'SMTP-аккаунт'},
      {name:'host',label:'SMTP-сервер'},
      {name:'port',label:'SMTP-порт',type:'number',max:65535},
      {name:'timeout-ms',label:'Таймаут SMTP, мс',type:'number',max:2147483647},
      {name:'security',label:'Защита SMTP',options:['starttls','tls','none']},
    ],
    method: [],
  },
}

export function serviceTypeFor(kind: string): ServiceType | undefined {
  switch (kind) {
    case 'http': return 'http'
    case 'grpc': return 'grpc'
    case 'kafka.publish': return 'kafka'
    case 'nats.publish': return 'nats'
    case 'rabbitmq.publish': return 'rabbitmq'
    case 'redis': return 'redis'
    case 'mail': return 'mail'
  }
}

export function httpEndpointOptions(methods: ServiceMethod[]) {
  const options = new Map<string, ServiceMethod>()
  for (const method of methods) {
    const { method: verb, url, contracts } = method.settings
    if (!verb || !url) continue
    const label = verb.toUpperCase()+' '+url
    if (!options.has(label) || (!options.get(label)?.settings.contracts && contracts)) {
      options.set(label,method)
    }
  }
  return [...options].map(([label,method]) => ({label,method}))
}
