import Ajv2020 from 'ajv/dist/2020.js'
import { isMap, map, own, str, type YamlMap } from './scenario'

function pointer(path: string): string[] {
  if (path === '') return []
  if (!path.startsWith('/') || /~(?:[^01]|$)/.test(path)) throw new Error('Некорректный JSON Pointer: ' + path)
  return path.slice(1).split('/').map(part => part.replaceAll('~1','/').replaceAll('~0','~'))
}

function valueAt(input: unknown, path: string): unknown {
  let value = input
  for (const key of pointer(path)) {
    if (Array.isArray(value)) value = /^(?:0|[1-9]\d*)$/.test(key) ? value[Number(key)] : undefined
    else value = isMap(value) ? own(value, key) : undefined
  }
  return value
}

function put(output: YamlMap, path: string, value: unknown) {
  const segments = pointer(path)
  const last = segments.pop()
  if (last === undefined) throw new Error('Целевой путь должен указывать на поле')
  let current = output
  for (const key of segments) {
    if (!Object.hasOwn(current,key)) current[key] = Object.create(null)
    if (!isMap(current[key])) throw new Error('Пересекающиеся целевые пути: ' + path)
    current = current[key] as YamlMap
  }
  if (Object.hasOwn(current,last)) throw new Error('Пересекающиеся целевые пути: ' + path)
  current[last] = value
}

function convert(value: unknown, type: unknown, path: string): unknown {
  if (!type || value === null) return value
  if (!['string','number','integer','boolean'].includes(typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(type) : '')) {
    throw new Error('Преобразование не подходит для ' + path)
  }
  const scalar = String(value)
  if (type === 'string') return scalar
  if (type === 'boolean') {
    if (/^(true|false)$/i.test(scalar)) return scalar.toLowerCase() === 'true'
    throw new Error('Ожидалось true или false: ' + path)
  }
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(scalar)) throw new Error('Ожидалось число: ' + path)
  const number = Number(scalar)
  if (!Number.isFinite(number) || (type === 'integer' && !Number.isSafeInteger(number)))
    throw new Error('Число вне диапазона предпросмотра: ' + path)
  return number
}

export function previewRemap(definition: YamlMap, schemas: YamlMap, input: unknown): unknown {
  const validator = new Ajv2020({ strict: false, validateFormats: false })
  function validate(key: string, data: unknown) {
    const name = str(definition[key])
    const schema = own(schemas, name)
    if (!isMap(schema) && typeof schema !== 'boolean') throw new Error('Схема отсутствует в комплекте: ' + (name || key))
    const check = validator.compile(schema)
    if (!check(data)) throw new Error(name + ' · ' + validator.errorsText(check.errors))
  }
  validate('source-schema', input)
  const output: YamlMap = Object.create(null)
  for (const [target, raw] of Object.entries(map(definition.fields))) {
    const config = map(raw)
    const source = typeof raw === 'string' ? raw : str(config.from)
    let value = valueAt(input, source)
    if (value === undefined) value = own(config,'default')
    if (value === undefined) {
      if (config.required) throw new Error('Источник отсутствует: ' + source)
      continue
    }
    put(output, target, convert(value, config.as, source))
  }
  validate('target-schema', output)
  const key = str(definition['result-key'])
  return key ? { [key]: output } : output
}
