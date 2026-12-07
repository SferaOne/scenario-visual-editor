<script setup lang="ts">
import type { ApiContracts, OpenApiPreview } from '../utils/openapi'
import { Plus, RefreshCw, Settings2, X } from '@lucide/vue'
import { serviceTypes, type Connection, type ConnectionListing, type ConnectionSettings, type ServiceMethod, type ServiceType } from '../utils/connections'

const emit = defineEmits<{ connections: [items: Connection[]] }>()
const api = '/api/v1/connections'
const apiToken = useState('scenario-api-token', () => '')
const apiTokenRequired = useState('scenario-api-token-required', () => false)
const settingsToken = ref('')
const modal = ref<HTMLDialogElement>()
const serviceForm = ref<HTMLFormElement>()
let requestedConnection: string | undefined
const listing = ref<ConnectionListing>()
const busy = ref(false)
const message = ref('')
const error = ref('')
const selected = ref('')
const service = ref<{name:string; type:ServiceType; settings:ConnectionSettings; existing:boolean}>()
const method = ref<{name:string; settings:ConnectionSettings; existing:boolean; contracts?:ApiContracts}>()
const apiSpec = ref<OpenApiPreview>()
const specSource = ref('')
const importNames = ref<string[]>([])
const importService = ref('')
const importUrl = ref('')

const aliasPattern = '[a-zA-Z0-9][a-zA-Z0-9_.\\-]{0,79}'

const selectedService = computed(() => listing.value?.connections.find(item => item.name === selected.value))
const selectedType = computed(() => selectedService.value?.type === 'other' ? undefined : selectedService.value?.type)
const methodFields = computed(() => selectedType.value ? serviceTypes[selectedType.value].method : [])
const needsSettingsToken = computed(() => listing.value?.settings_token_required ?? true)
const readOnlyMessage = computed(() => {
  if (!listing.value || listing.value.writable) return ''
  return listing.value.settings_token_required === undefined
    ? 'Запущена прежняя версия сервиса управления сценариями. Обновите backend для добавления и импорта методов.'
    : 'Backend разрешает только просмотр каталога. Редактирование отключено в его настройках.'
})
const canWrite = computed(() => listing.value?.writable && !busy.value && (!needsSettingsToken.value || !!settingsToken.value.trim()))

async function fetchCatalog<T>(verb: string, path: string, data?: object, protectedWrite = false): Promise<T> {
  const headers: Record<string,string> = {}
  if (apiToken.value.trim()) headers.Authorization = 'Bearer '+apiToken.value.trim()
  if (protectedWrite && settingsToken.value.trim()) headers['X-Connections-Token'] = settingsToken.value.trim()
  if (data) headers['Content-Type'] = 'application/json'
  const response = await fetch(api+path,{method:verb,headers,body:data ? JSON.stringify(data) : undefined})
  const body = await response.json().catch(() => null)
  if (response.status === 401) apiTokenRequired.value = true
  if (!response.ok) throw new Error(body?.error || 'Сервис сценариев вернул HTTP '+response.status)
  return body as T
}
function failureMessage(failure: unknown) {
  return failure instanceof TypeError ? 'Сервис сценариев недоступен.'
    : failure instanceof Error ? failure.message : String(failure)
}
async function request(verb = 'GET', path = '', data?: object) {
  if (busy.value) return false
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    listing.value = await fetchCatalog<ConnectionListing>(verb,path,data,verb !== 'GET')
    if (!selectedService.value) selected.value = listing.value.connections[0]?.name ?? ''
    emit('connections',listing.value.connections)
    if (verb === 'GET') openRequestedConnection()
    return true
  } catch (failure) {
    error.value = failureMessage(failure)
    if (verb === 'GET') {
      listing.value = undefined
      emit('connections',[])
    }
    return false
  } finally { busy.value = false }
}
function servicePath(name: string) {
  return '/'+encodeURIComponent(name)
}
function methodPath(serviceName: string, methodName: string) {
  return servicePath(serviceName)+'/methods/'+encodeURIComponent(methodName)
}
function show(connection?: string) {
  requestedConnection = connection
  if (connection) {
    service.value = undefined
    method.value = undefined
  }
  modal.value?.showModal()
  void request()
}
function openRequestedConnection() {
  const name = requestedConnection
  requestedConnection = undefined
  if (!name || !modal.value?.open || !listing.value) return
  const connection = listing.value.connections.find(item => item.name === name)
  if (!connection) {
    error.value = 'Подключение «'+name+'» больше не найдено в каталоге.'
    return
  }
  selected.value = name
  if (!listing.value.writable) return
  editService(connection)
  nextTick(() => serviceForm.value?.querySelector<HTMLElement>(
    'input:not([readonly]):not([disabled]), select:not([disabled])')?.focus())
}
function closeCatalog() {
  settingsToken.value = ''
  requestedConnection = undefined
}
function selectService(event: Event) {
  selected.value = (event.target as HTMLSelectElement).value
  service.value = undefined
  method.value = undefined
}
function editService(item?: Connection) {
  if (item?.type === 'other') return
  service.value = {name:item?.name ?? '',type:item?.type ?? 'http',
    settings:{...(item?.settings ?? (item?.base_url ? {'base-url':item.base_url} : {}))},existing:!!item}
  method.value = undefined
}
function editMethod(item?: ServiceMethod) {
  const {contracts,...settings} = item?.settings ?? {}
  method.value = {name:item?.name ?? '',settings,contracts,existing:!!item}
  service.value = undefined
}
function clean(values: ConnectionSettings) {
  return Object.fromEntries(Object.entries(values)
    .map(([key,value]) => [key,typeof value === 'string' ? value.trim() : value] as const)
    .filter(([,value]) => value !== ''))
}
async function saveService() {
  if (!service.value) return
  const {name,type,settings} = service.value
  if (!service.value.existing && listing.value?.connections.some(item => item.name === name)) {
    error.value = 'Сервис с таким псевдонимом уже существует.'
    return
  }
  if (await request('PUT',servicePath(name),{type,settings:clean(settings)})) {
    selected.value = name
    service.value = undefined
    message.value = 'Сервис сохранён.'
  }
}
async function saveMethod() {
  if (!method.value) return
  const {name,settings} = method.value
  if (!method.value.existing && selectedService.value?.methods?.some(item => item.name === name)) {
    error.value = 'Метод с таким псевдонимом уже существует.'
    return
  }
  if (await request('PUT',methodPath(selected.value,name),{...clean(settings),contracts:method.value.contracts})) {
    method.value = undefined
    message.value = 'Метод сохранён.'
  }
}
function closePreview() {
  apiSpec.value = undefined
  specSource.value = ''
}
async function loadSpec(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  closePreview()
  error.value = ''
  message.value = ''
  busy.value = true
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error('Файл OpenAPI превышает 4 МБ.')
    const source = await file.text()
    const spec = await fetchCatalog<OpenApiPreview>('POST','/openapi/preview',{source})
    importService.value = selectedType.value === 'http' ? selected.value : ''
    importUrl.value = spec.server
    const existing = new Set(listing.value?.connections.find(item => item.name === importService.value)?.methods?.map(item => item.name))
    importNames.value = spec.operations.filter(item => !existing.has(item.name)).map(item => item.name)
    specSource.value = source
    apiSpec.value = spec
  } catch (failure) {
    error.value = failureMessage(failure)
  } finally { busy.value = false }
}
async function saveSpec() {
  const alias = importService.value
  if (!apiSpec.value || !canWrite.value) return
  const current = listing.value?.connections.find(item => item.name === alias)
  if (current && current.type !== 'http') {
    error.value = 'Выберите HTTP-сервис.'
    return
  }
  const replace = current?.methods?.some(item => importNames.value.includes(item.name)) ?? false
  if (replace && !window.confirm('Заменить выбранные существующие методы и их контракты?')) return
  if (await request('POST',servicePath(alias)+'/openapi',{
    source:specSource.value, methods:importNames.value, base_url:importUrl.value.trim(), replace_existing:replace,
  })) {
    selected.value = alias
    message.value = 'Импортировано методов: '+importNames.value.length+'.'
    closePreview()
  }
}
async function removeService(item: Connection) {
  if (!window.confirm('Удалить настройки сервиса '+item.name+' из БД?')) return
  if (await request('DELETE',servicePath(item.name))) {
    service.value = undefined
    method.value = undefined
    message.value = 'Настройки сервиса удалены из БД.'
  }
}
async function removeMethod(item: ServiceMethod) {
  if (!window.confirm('Удалить метод '+item.name+' из каталога?')) return
  if (await request('DELETE',methodPath(selected.value,item.name))) {
    method.value = undefined
    message.value = 'Метод удалён.'
  }
}

onMounted(() => { void request() })
defineExpose({show})
</script>

<template>
  <dialog ref="modal" class="editor-dialog connections-dialog" @close="closeCatalog">
    <header class="dialog-header">
      <h2><Settings2 :size="18" /> Каталог сервисов</h2>
      <button class="icon-button" aria-label="Закрыть" @click="modal?.close()"><X :size="18" /></button>
    </header>
    <div class="registry-body">
      <div class="registry-line">
        <label v-if="apiTokenRequired">Токен API <input v-model="apiToken" type="password" autocomplete="off" @change="request()"></label>
        <label v-if="listing?.writable && needsSettingsToken">Токен настроек <input v-model="settingsToken" type="password" autocomplete="off"></label>
        <button type="button" class="button compact" :disabled="busy" @click="request()"><RefreshCw :size="15" /> Обновить</button>
      </div>
      <p v-if="error" class="field-error" role="alert">{{ error }}</p>
      <p v-if="message" class="status-checked" role="status">{{ message }}</p>
      <p v-if="readOnlyMessage" class="field-error" role="status">{{ readOnlyMessage }}</p>
      <template v-if="listing">
        <p v-if="!listing.connections.length" class="muted">Каталог пуст.</p>
        <label class="property-field"><span>Импорт OpenAPI (YAML / JSON)</span>
          <input type="file" accept=".yaml,.yml,.json" :disabled="busy || !listing.writable" @change="loadSpec">
        </label>
        <form v-if="apiSpec" class="connection-form" @submit.prevent="saveSpec">
          <h3>{{ apiSpec.title || 'OpenAPI' }}</h3>
          <div class="registry-line">
            <label>Псевдоним HTTP-сервиса
              <input v-model="importService" list="catalog-http-aliases" :pattern="aliasPattern" required>
              <datalist id="catalog-http-aliases"><option v-for="item of listing.connections.filter(item => item.type === 'http')" :key="item.name" :value="item.name" /></datalist>
            </label>
            <label v-if="!listing.connections.some(item => item.name === importService)">Базовый URL
              <input v-model="importUrl" type="url" required>
            </label>
          </div>
          <div class="connections-table"><table>
            <thead><tr><th>Импорт</th><th>Метод</th><th>Запрос</th><th>Ответы</th></tr></thead>
            <tbody><tr v-for="item of apiSpec.operations" :key="item.name">
              <td><input v-model="importNames" type="checkbox" :value="item.name" :aria-label="item.name"></td>
              <td><code>{{ item.method }} {{ item.url }}</code> · {{ item.name }}</td>
              <td>{{ item.request_types.join(', ') }}</td><td>{{ item.response_codes.join(', ') }}</td>
            </tr></tbody>
          </table></div>
          <div class="registry-actions">
            <button type="submit" class="button primary compact" :disabled="!canWrite || !importNames.length">Импортировать выбранные</button>
            <button type="button" class="button compact" @click="closePreview" :disabled="busy">Отмена</button>
          </div>
        </form>
        <div class="registry-line">
          <label>Сервис
            <select :value="selected" :disabled="busy" @change="selectService">
              <option value="">Выберите сервис</option>
              <option v-for="item in listing.connections" :key="item.name" :value="item.name">
                {{ item.name }} · {{ item.type === 'other' ? item.type : serviceTypes[item.type].label }}
              </option>
            </select>
          </label>
          <button class="button compact" :disabled="busy || !listing.writable" @click="editService()"><Plus :size="15" /> Добавить сервис</button>
          <button v-if="listing.writable && selectedService && selectedType" class="button compact" :disabled="busy" @click="editService(selectedService)">Настройки сервиса</button>
          <button v-if="listing.writable && selectedService?.overridden" class="button compact danger" :disabled="!canWrite" @click="removeService(selectedService)">Удалить настройки из БД</button>
        </div>

        <dl v-if="selectedService && selectedType && !service" class="catalog-settings">
          <template v-for="field in serviceTypes[selectedType].connection" :key="field.name">
            <template v-if="selectedService.settings?.[field.name] !== undefined">
              <dt>{{ field.label }}</dt>
              <dd>{{ selectedService.settings[field.name] }}</dd>
            </template>
          </template>
          <template v-if="selectedService.base_url && !selectedService.settings">
            <dt>Базовый URL</dt><dd>{{ selectedService.base_url }}</dd>
          </template>
        </dl>

        <form v-if="service" ref="serviceForm" class="connection-form" @submit.prevent="saveService">
          <div class="registry-line">
            <label>Псевдоним сервиса <input v-model="service.name" :pattern="aliasPattern" required :readonly="service.existing"></label>
            <label>Протокол
              <select v-model="service.type" :disabled="service.existing" @change="service.settings = {}">
                <option v-for="(spec,type) in serviceTypes" :key="type" :value="type">{{ spec.label }}</option>
              </select>
            </label>
          </div>
          <CatalogFields :fields="serviceTypes[service.type].connection" :values="service.settings"
            @field="(key,value) => { if (service) service.settings[key] = value }" />
          <div class="registry-actions">
            <button type="submit" class="button compact primary" :disabled="!canWrite">Сохранить сервис</button>
            <button type="button" class="button compact" @click="service = undefined">Отмена</button>
          </div>
        </form>

        <section v-if="selectedService && methodFields.length" class="connection-form">
          <h3>Методы · {{ selectedService.name }}</h3>
          <div v-if="selectedService.methods?.length" class="connections-table">
            <table>
              <thead><tr><th>Метод</th><th>Параметры вызова</th><th v-if="listing.writable">Действия</th></tr></thead>
              <tbody>
                <tr v-for="item in selectedService.methods" :key="item.name">
                  <td><code>{{ item.name }}</code></td>
                  <td>{{ methodFields.map(field => item.settings[field.name as keyof ServiceMethod['settings']]).filter(Boolean).join(' · ') }}
                    <small v-if="item.settings.contracts" class="muted"> · OpenAPI</small>
                  </td>
                  <td v-if="listing.writable">
                    <button class="button compact" :disabled="busy" @click="editMethod(item)">Изменить</button>
                    <button class="button compact danger" :disabled="!canWrite" @click="removeMethod(item)">Удалить</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="muted">У сервиса пока нет методов.</p>
          <div v-if="listing.writable && !method" class="registry-actions">
            <button type="button" class="button compact" :disabled="busy" @click="editMethod()"><Plus :size="15" /> Добавить метод</button>
          </div>
          <form v-if="method" class="connection-form" @submit.prevent="saveMethod">
            <label>Псевдоним метода <input v-model="method.name" :pattern="aliasPattern" required :readonly="method.existing"></label>
            <CatalogFields :fields="methodFields" :values="method.settings"
              @field="(key,value) => { if (method) method.settings[key] = value }" />
            <InspectorYamlField v-if="selectedType === 'http'" label="Контракты OpenAPI (YAML)" :value="method.contracts" map-only
              @value="value => { if (method) method.contracts = value as ApiContracts | undefined }" />
            <div class="registry-actions">
              <button type="submit" class="button compact primary" :disabled="!canWrite">Сохранить метод</button>
              <button type="button" class="button compact" @click="method = undefined">Отмена</button>
            </div>
          </form>
        </section>
        <p v-if="selectedType === 'mail'" class="muted">Шаблон письма задаётся в свойствах почтовой активности.</p>
      </template>
    </div>
  </dialog>
</template>
