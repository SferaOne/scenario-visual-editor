<script setup lang="ts">
import { Play, Plus, Save, Trash2 } from '@lucide/vue'
import { map, own, parseValue, str, yamlText, type YamlMap } from '../utils/scenario'
import { previewRemap } from '../utils/remap'

const props = defineProps<{ operation: YamlMap; schemas: YamlMap }>()
const emit = defineEmits<{ fields: [fields:YamlMap] }>()
type Rule = {id:number;target:string;source:string;as:string;fallback:string;required:boolean}
let serial = 0
const rows = ref<Rule[]>([])
const sample = ref('{}')
const result = ref('')
const error = ref('')
const saved = ref(false)

watch(() => props.operation.fields, fields => {
  rows.value = Object.entries(map(fields)).map(([target,raw]) => {
    const config = map(raw)
    return {
      id:++serial,target,source:typeof raw === 'string' ? raw : str(config.from),as:str(config.as),
      fallback:yamlText(own(config,'default')).trimEnd(),required:config.required === true,
    }
  })
},{immediate:true})

function escapedKey(key: string) {
  return key.replaceAll('~','~0').replaceAll('/','~1')
}
function schemaPaths(schema: unknown, prefix=''): string[] {
  return Object.entries(map(map(schema).properties)).flatMap(([key,child]) => {
    const pointer = prefix+'/'+escapedKey(key)
    return [pointer,...schemaPaths(child,pointer)]
  })
}
const sourcePaths = computed(() => schemaPaths(own(props.schemas,str(props.operation['source-schema']))))
const targetPaths = computed(() => schemaPaths(own(props.schemas,str(props.operation['target-schema']))))
function add() {
  rows.value.push({id:++serial,target:'',source:'',as:'',fallback:'',required:false})
  saved.value = false
}
function validatePointer(value: string) {
  if (value && (!value.startsWith('/') || /~(?:[^01]|$)/.test(value))) throw new Error('Укажите JSON Pointer: '+value)
}
function toFields() {
  const fields: YamlMap = Object.create(null)
  for (const row of rows.value) {
    if (!row.target.trim()) throw new Error('У каждой строки должно быть целевое поле.')
    validatePointer(row.target)
    validatePointer(row.source)
    if (Object.hasOwn(fields,row.target)) throw new Error('Повторяющееся целевое поле: '+row.target)
    const config: YamlMap = {from:row.source}
    if (row.as) config.as = row.as
    if (row.fallback.trim()) config.default = parseValue(row.fallback)
    if (row.required) config.required = true
    if (!row.source && Object.keys(config).length > 1) throw new Error('Для преобразования, default или required укажите путь источника.')
    fields[row.target] = Object.keys(config).length === 1 ? row.source : config
  }
  return fields
}
function run(save: boolean) {
  error.value = ''
  try {
    const fields = toFields()
    if (save) {
      emit('fields',fields)
      saved.value = true
    } else result.value = JSON.stringify(previewRemap({...props.operation,fields},props.schemas,JSON.parse(sample.value)),null,2)
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure)
    result.value = ''
  }
}
</script>

<template>
  <div class="mapping-content" @input="saved = false">
    <div class="schema-pair">
      <div><span>Схема входа</span><code>{{ operation['source-schema'] || 'Выберите в свойствах' }}</code></div>
      <div><span>Схема выхода</span><code>{{ operation['target-schema'] || 'Выберите в свойствах' }}</code></div>
    </div>
    <datalist id="remap-source-paths"><option v-for="path of sourcePaths" :key="path" :value="path" /></datalist>
    <datalist id="remap-target-paths"><option v-for="path of targetPaths" :key="path" :value="path" /></datalist>
    <div v-for="row of rows" :key="row.id" class="mapping-row">
      <label>Поле назначения <input v-model="row.target" list="remap-target-paths" placeholder="/amount"></label>
      <label>Путь источника <input v-model="row.source" list="remap-source-paths" placeholder="/document/amount"></label>
      <label>Тип <select v-model="row.as"><option value="">Как есть</option><option>string</option><option>number</option><option>integer</option><option>boolean</option></select></label>
      <label>По умолчанию <input v-model="row.fallback" placeholder="YAML"></label>
      <label class="required-check"><input v-model="row.required" type="checkbox"> Обяз.</label>
      <button class="icon-button danger" aria-label="Удалить правило" @click="rows = rows.filter(item => item.id !== row.id); saved = false"><Trash2 :size="16" /></button>
    </div>
    <button class="button compact" @click="add"><Plus :size="15" /> Правило</button>
    <div class="mapping-preview">
      <label>Тестовый JSON <textarea v-model="sample" rows="5" spellcheck="false"></textarea></label>
      <div><span>Результат</span><pre aria-live="polite">{{ result || '{}' }}</pre></div>
    </div>
    <p v-if="error" class="field-error" role="alert">{{ error }}</p>
    <div class="mapping-actions">
      <button class="button" @click="run(false)"><Play :size="15" /> Проверить JSON</button>
      <button class="button primary" @click="run(true)"><Save :size="15" /> Сохранить правила</button>
      <span v-if="saved" class="status-checked" role="status">Правила сохранены</span>
    </div>
  </div>
</template>
