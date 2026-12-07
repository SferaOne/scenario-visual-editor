import { map, own, str } from './scenario'

export type SchemaField = { path: string; type: string; presence: string }

export function schemaFields(schema: unknown): SchemaField[] {
  const rows: SchemaField[] = []
  const childPath = (path: string, key: string) => path + '/' + key.replaceAll('~','~0').replaceAll('/','~1')
  function visit(raw: unknown, path: string, presence: string, trail: string[], depth: number) {
    if (depth > 12 || rows.length >= 120) return
    const node = map(raw)
    const ref = str(node.$ref)
    if (ref.startsWith('#/') && !trail.includes(ref)) {
      const target = ref.slice(2).split('/').reduce<unknown>((part, key) =>
        own(map(part), key.replaceAll('~1','/').replaceAll('~0','~')), schema)
      if (target !== undefined) {
        visit(target,path,presence,[...trail,ref],depth+1)
        return
      }
    }
    const options = Array.isArray(node.oneOf) ? node.oneOf : Array.isArray(node.anyOf) ? node.anyOf : []
    if (options.length) {
      rows.push({path,type:node.oneOf ? 'Один вариант' : 'Любой вариант',presence})
      options.forEach((child,index) => visit(child,path+' ('+(index+1)+')','',trail,depth+1))
      return
    }
    const required = Array.isArray(node.required) ? node.required.filter((key): key is string => typeof key === 'string') : []
    const properties = map(node.properties)
    const type = Array.isArray(node.enum) ? node.enum.map(value => JSON.stringify(value)).join(' | ')
      : Object.hasOwn(node,'const') ? JSON.stringify(node.const)
      : Array.isArray(node.type) ? node.type.join(' | ')
      : str(node.type) || (raw === false ? 'Запрещено' : ref || (node.properties ? 'object' : node.items ? 'array' : 'Любой JSON'))
    rows.push({path,type,presence})
    for (const key of new Set([...Object.keys(properties),...required]))
      visit(own(properties,key),childPath(path === '/' ? '' : path,key),required.includes(key) ? 'Обяз.' : 'Необяз.',trail,depth+1)
    if (Object.hasOwn(node,'items')) visit(node.items,(path === '/' ? '' : path)+'/*','Элемент',trail,depth+1)
  }
  if (schema !== undefined) visit(schema,'/','',[],0)
  return rows
}
