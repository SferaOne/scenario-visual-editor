import type { YamlMap } from './scenario'

export type JsonSchema = YamlMap | boolean
export type ApiContracts = {
  parameters?: {name:string; in:string; required:boolean; schema?:JsonSchema}[]
  request?: JsonSchema
  requestMedia?: Record<string,JsonSchema>
  responseMedia?: Record<string,Record<string,JsonSchema>>
  responses?: Record<string,JsonSchema>
}
export type OpenApiPreview = {
  title: string
  server: string
  operations: {name:string; method:string; url:string; request_types:string[]; response_codes:string[]}[]
}
