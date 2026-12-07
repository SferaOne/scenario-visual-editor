import Ajv2020 from 'ajv/dist/2020'
import type { AnySchema, ValidateFunction } from 'ajv'
import type { YamlMap } from './scenario'
import type { JsonSchema } from './openapi'

export type ActivityContracts = {
  version: number
  operations: Record<string, {
    configuration: AnySchema
    request_schema_field?: string
    response_schema_field?: string
    request?: JsonSchema
    response?: JsonSchema
  }>
}

const validator = new Ajv2020({strict: false, allErrors: true})
const compiled = new WeakMap<ActivityContracts, Map<string, ValidateFunction>>()

export function contractIssues(contracts: ActivityContracts | null, operation: YamlMap) {
  const kind = operation.kind
  if (!contracts || typeof kind !== 'string' || !Object.hasOwn(contracts.operations, kind)) return []
  let validators = compiled.get(contracts)
  if (!validators) {
    validators = new Map()
    compiled.set(contracts, validators)
  }
  let validate = validators.get(kind)
  if (!validate) {
    validate = validator.compile(contracts.operations[kind]!.configuration)
    validators.set(kind, validate)
  }
  if (validate(operation)) return []
  return (validate.errors ?? []).filter(issue => !['oneOf','if'].includes(issue.keyword)).map(issue => ({
    path: issue.keyword === 'required' ? issue.instancePath + '/' + issue.params.missingProperty : issue.instancePath || '/',
    message: issue.message ?? 'не соответствует контракту',
  }))
}

export function useActivityContracts() {
  const contracts = useState<ActivityContracts | null>('activity-contracts', () => null)
  const token = useState('scenario-api-token', () => '')
  onMounted(() => {
    watch(token, async () => {
      if (contracts.value) return
      const headers = token.value.trim() ? {Authorization: 'Bearer '+token.value.trim()} : undefined
      try {
        contracts.value = await $fetch<ActivityContracts>('/api/v1/activity-contracts', {headers})
      } catch {
        // The editor can still open existing drafts while the catalog is unavailable.
      }
    }, {immediate: true})
  })
  return contracts
}
