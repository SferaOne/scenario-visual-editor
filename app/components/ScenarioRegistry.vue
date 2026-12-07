<script setup lang="ts">
import { Archive, CircleAlert, CloudUpload, Database, Download, Play, RefreshCw, Save, X } from '@lucide/vue'
import type { ScenarioRevisionRef, ScenarioSnapshot } from '../utils/scenario'

type Scenario = { id: string; name: string; latest_version: number }
type Revision = {
  version: number
  entry: string
  sha256: string
  state: 'DRAFT' | 'INVALID' | 'VALIDATED'
  release_sha256?: string
  validation_error?: string
  deployment_id?: string
}
type Deployment = {
  id: string
  state: 'QUEUED' | 'STARTING' | 'READY' | 'FAILED' | 'STOPPED'
  error?: string
  desired_state: 'RUNNING' | 'STOPPED'
  workers?: { task_queue: string; sha256: string; health_url?: string }[]
}

const props = defineProps<{
  entry?: string
  name: string
  bundle: () => ScenarioSnapshot
}>()
const emit = defineEmits<{
  load: [archive: Uint8Array, revision: ScenarioRevisionRef]
  saved: [revision: ScenarioRevisionRef]
}>()
const dialog = ref<HTMLDialogElement>()
const token = useState('scenario-api-token', () => '')
const apiTokenRequired = useState('scenario-api-token-required', () => false)
const scenarios = ref<Scenario[]>([])
const revisions = ref<Revision[]>([])
const selected = ref('')
const revisionNumber = ref(0)
const deployment = ref<Deployment>()
const name = ref('')
const busy = ref(false)
const error = ref('')
const report = ref('')
let poll: ReturnType<typeof setTimeout> | undefined
let generation = 0

const revision = computed(() => revisions.value.find(item => item.version === revisionNumber.value))
const specific = computed(() => '/scenarios/'+selected.value+'/versions/'+revisionNumber.value)
const phase: Record<string,string> = {
  DRAFT:'Черновик', INVALID:'Ошибки проверки', VALIDATED:'Проверена', QUEUED:'Ожидает запуска',
  STARTING:'Запускается', READY:'Готов', FAILED:'Ошибка', STOPPED:'Остановлен',
}

async function request(path: string, method='GET', data?: unknown, permitted: number[] = []) {
  const headers: Record<string,string> = {}
  if (token.value.trim()) headers.Authorization = 'Bearer '+token.value.trim()
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch('/api/v1'+path,{
      method,headers,body:data === undefined ? undefined : JSON.stringify(data),
    })
  } catch {
    throw new Error('Сервис сценариев недоступен. Проверьте адрес и запуск backend.')
  }
  if (response.status === 401) apiTokenRequired.value = true
  if (!response.ok && !permitted.includes(response.status)) {
    const failure = await response.json().catch(() => ({}))
    throw new Error(failure.error || 'Сервер вернул HTTP '+response.status)
  }
  return response
}

async function act(work: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  report.value = ''
  try { await work() } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure)
  } finally { busy.value = false }
}
function cancelPoll() {
  generation++
  if (poll) clearTimeout(poll)
}
async function status(id: string, waitForStop = false) {
  cancelPoll()
  const turn = generation
  const fetchStatus = async () => {
    try {
      const current = await (await request('/deployments/'+id)).json() as Deployment
      if (turn !== generation) return
      deployment.value = current
      if (dialog.value?.open && (current.state === 'STARTING' || (waitForStop && current.state === 'READY'))) {
        poll = setTimeout(fetchStatus,2000)
      }
    } catch (failure) {
      if (turn === generation) error.value = failure instanceof Error ? failure.message : String(failure)
    }
  }
  await fetchStatus()
}
async function chooseVersion(number: number) {
  revisionNumber.value = number
  cancelPoll()
  deployment.value = undefined
  if (revision.value?.deployment_id) await status(revision.value.deployment_id)
}
async function getVersions(id: string, number?: number) {
  selected.value = id
  cancelPoll()
  deployment.value = undefined
  revisions.value = id ? await (await request('/scenarios/'+id+'/versions')).json() as Revision[] : []
  name.value = scenarios.value.find(item => item.id === id)?.name ?? ''
  await chooseVersion(number ?? revisions.value[0]?.version ?? 0)
}
async function refresh(preferred = selected.value, number?: number) {
  scenarios.value = await (await request('/scenarios')).json() as Scenario[]
  const matching = scenarios.value.find(item => item.id === preferred)
  await getVersions(matching?.id ?? (number === undefined ? scenarios.value[0]?.id ?? '' : ''),matching ? number : undefined)
}
function source(entry: string, bytes: Uint8Array) {
  const parts: string[] = []
  for (let offset=0; offset<bytes.length; offset+=0x6000) {
    parts.push(String.fromCharCode(...bytes.subarray(offset,offset+0x6000)))
  }
  return { entry,bundle_base64:btoa(parts.join('')) }
}
async function persist(title: string, id?: string) {
  const entry = props.entry
  if (!entry) throw new Error('В редакторе нужен YAML сценария.')
  const snapshot = props.bundle()
  const payload = source(entry,snapshot.bytes)
  let result: ScenarioRevisionRef
  if (id) {
    const current = await (await request('/scenarios/'+id+'/versions','POST',payload)).json() as Revision
    result = {id,entry:current.entry,name:title,version:current.version}
  } else {
    const current = await (await request('/scenarios','POST',{ ...payload,name:title })).json() as Scenario
    result = {id:current.id,entry,name:current.name,version:current.latest_version}
  }
  const active = snapshot.markSaved()
  if (active) emit('saved',result)
  return {result,active}
}
async function saveWorkspace(target?: ScenarioRevisionRef) {
  if (busy.value) throw new Error('Дождитесь завершения операции с реестром.')
  busy.value = true
  try {
    const title = target ? scenarios.value.find(item => item.id === target.id)?.name ?? target.name : props.name.trim()
    return await persist(title,target?.id)
  } finally { busy.value = false }
}
function create() {
  return act(async () => {
    const title = window.prompt('Название сценария', props.name.trim())
    if (title === null || !title.trim()) return
    const {result} = await persist(title.trim())
    await refresh(result.id,result.version)
    report.value = 'Сценарий сохранён в БД.'
  })
}
function newRevision() {
  return act(async () => {
    const scenarioName = scenarios.value.find(item => item.id === selected.value)?.name ?? props.name
    if (!selected.value) return
    const {result} = await persist(scenarioName,selected.value)
    await refresh(result.id,result.version)
    report.value = 'Создана версия '+result.version+'.'
  })
}
function rename() {
  return act(async () => {
    if (!name.value.trim()) throw new Error('Введите название.')
    await request('/scenarios/'+selected.value,'PATCH',{name:name.value.trim()})
    await refresh(selected.value,revisionNumber.value)
    report.value = 'Название сохранено.'
  })
}
function archive() {
  return act(async () => {
    if (!window.confirm('Архивировать сценарий? История версий сохранится.')) return
    await request('/scenarios/'+selected.value,'DELETE')
    await refresh('')
    report.value = 'Сценарий архивирован.'
  })
}
function load() {
  return act(async () => {
    const current = revision.value
    const id = selected.value
    if (!current || !id) return
    const scenarioName = scenarios.value.find(item => item.id === id)?.name ?? current.entry
    const archive = new Uint8Array(await (await request(specific.value+'/bundle')).arrayBuffer())
    emit('load',archive,{id,entry:current.entry,name:scenarioName,version:current.version})
    dialog.value?.close()
  })
}
function validate() {
  return act(async () => {
    const current = await (await request(specific.value+'/validate','POST',undefined,[422])).json() as Revision
    revisions.value = revisions.value.map(item => item.version === current.version ? current : item)
    if (current.state === 'VALIDATED') report.value = 'Версия проверена на сервере.'
  })
}
async function downloadWorkerPackage(id: string, version: number, entry: string) {
  const path = '/scenarios/'+id+'/versions/'+version+'/worker-package?entry='+encodeURIComponent(entry)
  const response = await request(path)
  const filename = entry.split('/').at(-1)?.replace(/\.ya?ml$/i,'') ?? 'scenario'
  await downloadZip(response,filename+'-worker-v'+version+'.zip')
}
async function downloadZip(response: Response, filename: string) {
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url),1000)
}
function downloadSource() {
  return act(async () => {
    const current = revision.value
    if (!current) return
    await downloadZip(await request(specific.value+'/bundle'),'scenario-v'+current.version+'.zip')
  })
}
function downloadRelease() {
  return act(async () => {
    const current = revision.value
    if (!current || current.state !== 'VALIDATED') return
    await downloadWorkerPackage(selected.value,current.version,current.entry)
    report.value = 'ZIP сценария передан на скачивание.'
  })
}
function publish() {
  return act(async () => {
    if (revision.value?.state !== 'VALIDATED') return
    const current = await (await request(specific.value+'/publish','POST')).json() as Deployment
    deployment.value = current
    report.value = 'Запрос на развёртывание сохранён.'
    if (revision.value) revision.value.deployment_id = current.id
    await status(current.id)
  })
}
function stop() {
  return act(async () => {
    if (!deployment.value || !window.confirm('Остановить воркеры этого релиза?')) return
    const id = deployment.value.id
    await request('/deployments/'+id+'/stop','POST')
    await status(id,true)
    report.value = 'Остановка запрошена.'
  })
}
function show(preferred?: string, version?: number) {
  dialog.value?.showModal()
  void act(() => refresh(preferred,version))
}
onUnmounted(cancelPoll)
defineExpose({ show, saveWorkspace, downloadWorkerPackage })
</script>

<template>
  <dialog ref="dialog" class="editor-dialog registry-dialog" @close="cancelPoll">
    <header class="dialog-header">
      <h2><Database :size="17" /> Сценарии и версии</h2>
      <button class="icon-button" aria-label="Закрыть" @click="dialog?.close()"><X :size="18" /></button>
    </header>
    <div class="registry-body">
      <div class="registry-line">
        <label v-if="apiTokenRequired">Токен API <input v-model="token" type="password" autocomplete="off" placeholder="Для защищённого backend"></label>
        <button class="button compact" :disabled="busy" @click="act(() => refresh())"><RefreshCw :size="15" /> Обновить</button>
      </div>
      <div class="registry-line">
        <label>Сценарий
          <select :value="selected" :disabled="busy" @change="act(() => getVersions(($event.target as HTMLSelectElement).value))">
            <option value="">Выберите сценарий</option>
            <option v-for="scenario of scenarios" :key="scenario.id" :value="scenario.id">{{ scenario.name }}</option>
          </select>
        </label>
        <button class="button compact" :disabled="busy || !entry" @click="create"><Save :size="15" /> Создать из редактора</button>
      </div>
      <div v-if="selected" class="registry-line">
        <label>Название <input v-model="name"></label>
        <button class="button compact" :disabled="busy" @click="rename">Сохранить имя</button>
        <button class="button compact danger" :disabled="busy" @click="archive"><Archive :size="15" /> Архивировать</button>
      </div>
      <div v-if="selected" class="registry-line">
        <label>Версия
          <select :value="revisionNumber" :disabled="busy" @change="act(() => chooseVersion(Number(($event.target as HTMLSelectElement).value)))">
            <option v-for="item of revisions" :key="item.version" :value="item.version">v{{ item.version }} · {{ phase[item.state] }}</option>
          </select>
        </label>
        <button class="button compact" :disabled="busy || !entry" @click="newRevision"><Save :size="15" /> Новая версия из редактора</button>
      </div>
      <div v-if="revision" class="registry-revision">
        <span>Точка входа</span> <code>{{ revision.entry }}</code>
        <code class="registry-sha" :title="revision.sha256">{{ revision.sha256.slice(0,12) }}</code>
        <p v-if="revision.validation_error" class="field-error" role="alert">{{ revision.validation_error }}</p>
        <div class="registry-actions">
          <button class="button compact" :disabled="busy" @click="load"><Download :size="15" /> Открыть версию из БД</button>
          <button class="button compact" :disabled="busy" @click="downloadSource"><Download :size="15" /> Экспорт исходников</button>
          <button class="button compact" :disabled="busy" @click="validate"><Play :size="15" /> Проверить версию</button>
          <button class="button compact" :disabled="busy || revision.state !== 'VALIDATED'" @click="downloadRelease">
            <Archive :size="15" /> Скачать ZIP для worker
          </button>
          <button class="button compact primary" :disabled="busy || revision.state !== 'VALIDATED'" @click="publish">
            <CloudUpload :size="15" /> Опубликовать
          </button>
        </div>
        <p v-if="revision.state !== 'VALIDATED'" class="muted">Проверьте версию, чтобы скачать релиз или запросить развёртывание.</p>
        <p v-else-if="revision.release_sha256" class="muted">SHA-256 релиза <code :title="revision.release_sha256">{{ revision.release_sha256.slice(0,12) }}</code></p>
      </div>
      <section v-if="deployment" class="registry-deployment">
        <h3>Деплой · {{ phase[deployment.state] }}</h3>
        <p v-if="deployment.desired_state === 'STOPPED' && deployment.state !== 'STOPPED'" class="muted">Запрошена остановка</p>
        <p v-else-if="deployment.state === 'QUEUED'" class="muted">Развёртывание ожидает запуска standalone worker.</p>
        <p v-if="deployment.error" class="field-error" role="alert">{{ deployment.error }}</p>
        <ul v-if="deployment.workers?.length">
          <li v-for="worker in deployment.workers" :key="worker.task_queue">
            <code>{{ worker.task_queue }}</code><a v-if="worker.health_url" :href="worker.health_url" target="_blank" rel="noopener">Health</a>
            <details><summary>SHA-256 релиза</summary><code>{{ worker.sha256 }}</code></details>
          </li>
        </ul>
        <div class="registry-actions">
          <button class="button compact" :disabled="busy" @click="act(() => status(deployment!.id))">Обновить статус</button>
          <button v-if="deployment.desired_state === 'RUNNING' && ['QUEUED','STARTING','READY'].includes(deployment.state)" class="button compact danger" :disabled="busy" @click="stop">Остановить</button>
        </div>
      </section>
      <p v-if="error" class="field-error" role="alert"><CircleAlert :size="15" /> {{ error }}</p>
      <p v-else-if="report" class="status-checked" role="status">{{ report }}</p>
    </div>
  </dialog>
</template>
