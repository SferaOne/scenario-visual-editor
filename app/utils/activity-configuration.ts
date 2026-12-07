import { map, own, str, type YamlMap } from './scenario'

export function httpPathParameters(url: unknown) {
  return [...new Set(Array.from(str(url).matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g), match => match[1]!))]
}

export function missingHttpPathParameters(url: unknown, bindings: unknown) {
  const values = map(bindings)
  return httpPathParameters(url).filter(name => {
    const value = own(values, name)
    return value == null || typeof value === 'string' && !value.trim()
  })
}

export function activityConfigurationIssues(definition: YamlMap): string[] {
  if (definition.kind === 'mail') {
    const issues: string[] = []
    if (definition.transport !== undefined) {
      const transport = map(definition.transport)
      if (!['smtp','file'].includes(str(transport.delivery))) issues.push('укажите способ доставки на вкладке «Транспорт SMTP»')
      if (transport.delivery === 'smtp' && !str(transport.host).trim()) issues.push('укажите SMTP-сервер')
      if (transport.password !== undefined || transport.username !== undefined)
        issues.push('замените сохранённые SMTP-данные ссылкой на аккаунт')
      if (definition.account !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(str(definition.account)))
        issues.push('имя SMTP-аккаунта должно содержать буквы, цифры, дефис или подчёркивание')
      if (Boolean(transport['username-env']) !== Boolean(transport['password-env']))
        issues.push('укажите переменные логина и пароля SMTP вместе')
      for (const field of ['username-env','password-env']) {
        if (transport[field] && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(str(transport[field])))
          issues.push(field+' должен содержать имя переменной окружения')
      }
      return issues
    }
    if (!str(definition.connection).trim()) issues.push('укажите транспорт SMTP или почтовое подключение')
    if (!str(definition['message-transform']).trim()) {
      const message = map(definition.message)
      if (!str(message.subject).trim()) issues.push('укажите тему письма или файл JSLT')
      if (typeof message.text !== 'string') issues.push('укажите текст письма')
    }
    return issues
  }
  if (definition.kind !== 'http') return []
  return missingHttpPathParameters(definition.url ?? definition.path, definition['path-params'])
    .map(name => 'укажите path-params.' + name + ' для {' + name + '} в URL')
}
