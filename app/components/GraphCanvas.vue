<script setup lang="ts">
import { Braces, ChevronDown, ChevronUp, CircleDot, Clock3, CornerUpRight, GitBranch, Globe2, Layers2, Maximize, Minus, Plus, Repeat2, Workflow } from '@lucide/vue'
import { branches, branchTarget, componentDrag, gotoLinks, labelStep, list, stepName, stepType, str, type Anchors, type Point, type Side, type Step } from '../utils/scenario'

const props = defineProps<{
  nodes: Step[]
  top: boolean
  drafts: Step[]
  selected: string | null
  expanded: Set<string>
  positions: Map<string, Point>
  anchors: Map<string, Anchors>
  idFor: (step: Step) => string
  kindOf: (step: Step) => string
}>()
const emit = defineEmits<{
  select: [step: Step | null, owner?: Step]
  edit: [step: Step, owner?: Step, keyboard?: boolean]
  expand: [step: Step]
  branch: [step: Step, branch: Step, label: string]
  subflow: [step: Step]
  iterator: [step: Step]
  connect: [from: string, to: string, anchors: Anchors]
  palette: [key: string, point: Point, group?: string, after?: string]
  insert: [after: string, point: Point]
  nest: [step: string, group: string]
  reorder: [owner: string, member: string, before: string]
}>()

type Box = { x: number; y: number; width: number; height: number; header: number; row: number }
type Port = { id: string; side: Side }
type PointerAction = {
  id: number
  kind: 'pan' | 'node' | 'port' | 'member'
  origin: Point
  client: Point
  node?: string
  owner?: string
  port?: Port
  moved: boolean
}

const icons = { goto: CornerUpRight, iterator: Repeat2, parallel: Layers2, conditional: GitBranch, wait: Clock3, subflow: Workflow, remap: Braces, http: Globe2, 'http-iterator': Globe2 }
const directions: Record<Side, Point> = {
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 },
}
const sideNames: Record<Side, string> = { left: 'слева', right: 'справа', top: 'сверху', bottom: 'снизу' }
const sides: Side[] = ['left','top','right','bottom']
const viewport = ref<HTMLElement>()
const size = reactive({ width: 0, height: 0 })
const camera = reactive({ x: 0, y: 0, scale: 1 })
const pending = ref<Port | null>(null)
const cursor = ref<Point | null>(null)
const hoverGroup = ref<string | null>(null)
const hoverEdge = ref<string | null>(null)
const hoverMember = ref<string | null>(null)
const dropping = ref(false)
let action: PointerAction | undefined
let observer: ResizeObserver | undefined
let initialized = false

const all = computed(() => [...props.nodes, ...props.drafts])
const attached = computed(() => new Set(props.nodes.map(props.idFor)))
const boxes = computed(() => {
  const result = new Map<string, Box>()
  const columns = size.width < 455 ? 1 : size.width < 720 ? 2 : 3
  let nextY = 40
  let rowHeight = 0
  all.value.forEach((step, index) => {
    const id = props.idFor(step)
    const type = stepType(step)
    const routeCount = type === 'conditional' ? branches(step).length : 0
    const expanded = type === 'parallel' && props.expanded.has(id)
    const header = 82
    const width = expanded ? 224 : 200
    const height = header + (expanded
      ? Math.max(1,list(step.activities).length) * 58 + 10
      : routeCount ? Math.ceil(routeCount/2) * 27 + 10 : 0)
    const column = index % columns
    const row = Math.floor(index / columns)
    if (column === 0 && index) {
      nextY += rowHeight + 76
      rowHeight = 0
    }
    const position = props.positions.get(id) ?? { x: 35 + column * 278, y: nextY + (column === 1 ? 6 : 0) }
    result.set(id, { ...position, width, height, header, row })
    rowHeight = Math.max(rowHeight,height)
  })
  return result
})

function anchor(box: Box, side: Side): Point {
  if (side === 'left' || side === 'right') return {
    x: box.x + (side === 'left' ? 0 : box.width), y: box.y + box.header/2,
  }
  return { x: box.x + box.width/2, y: box.y + (side === 'top' ? 0 : box.height) }
}

function curve(from: Point, to: Point, fromSide: Side, toSide?: Side) {
  const length = Math.max(30, Math.min(112, Math.hypot(to.x-from.x,to.y-from.y) * .5))
  const a = directions[fromSide]
  const b = toSide ? directions[toSide] : { x: 0, y: 0 }
  const control1 = { x: from.x + a.x*length, y: from.y + a.y*length }
  const control2 = { x: to.x + b.x*length, y: to.y + b.y*length }
  return {
    path: 'M'+from.x+','+from.y+' C'+control1.x+','+control1.y+' '+control2.x+','+control2.y+' '+to.x+','+to.y,
    midpoint: { x: (from.x + 3*control1.x + 3*control2.x + to.x)/8, y: (from.y + 3*control1.y + 3*control2.y + to.y)/8 },
  }
}

const edges = computed(() => props.nodes.slice(0,-1).flatMap((step,index) => {
  const id = props.idFor(step)
  const next = props.nodes[index+1]
  if (!next || stepType(step) === 'goto') return []
  const target = props.idFor(next)
  const from = boxes.value.get(id)
  const to = boxes.value.get(target)
  if (!from || !to) return []
  const ports: Anchors = props.anchors.get(id+'|'+target) ??
    (from.row === to.row ? { from:'right',to:'left' } : { from:'bottom',to:'top' })
  return [{ id,target,ports,...curve(anchor(from,ports.from),anchor(to,ports.to),ports.from,ports.to) }]
}))

const gotoMarker = useId()
const jumps = computed(() => {
  if (!props.top) return []
  const tracks = new Map<string,number>()
  return gotoLinks(props.nodes).flatMap(link => {
    const from = boxes.value.get(props.idFor(link.from))
    const to = boxes.value.get(props.idFor(link.to))
    if (!from || !to) return []
    const id = props.idFor(link.from)
    const track = tracks.get(id) ?? 0
    tracks.set(id,track+1)
    const same = from === to
    const start = {x:from.x, y:from.y+from.header-14+track*3}
    const end = {x:to.x,y:to.y+(same ? 14 : 27)}
    const bend = Math.min(start.x,end.x)-38-track*15
    const vertical = same ? 0 : Math.sign(end.y - start.y) * Math.min(21, Math.abs(end.y-start.y)/2)
    const path = 'M'+start.x+','+start.y+' C'+bend+','+start.y+' '+bend+','+end.y+' '+end.x+','+end.y
    return [{ key:props.idFor(link.route), path, name:link.name,label:link.label,
      source:stepName(link.from), labelX:Math.min(start.x,end.x)-20-track*12, labelY:(start.y+end.y)/2-vertical }]
  })
})

const ghost = computed(() => {
  if (!pending.value || !cursor.value) return ''
  const box = boxes.value.get(pending.value.id)
  return box ? curve(anchor(box,pending.value.side),cursor.value,pending.value.side).path : ''
})

function fit() {
  if (!size.width || !size.height) return
  if (!boxes.value.size) {
    Object.assign(camera,{ x:0, y:0, scale:1 })
    return
  }
  const items = Array.from(boxes.value.values())
  const minX = Math.min(...items.map(box => box.x-25),...jumps.value.map(jump => jump.labelX-90))
  const minY = Math.min(...items.map(box => box.y))-23
  const maxX = Math.max(...items.map(box => box.x+box.width))+25
  const maxY = Math.max(...items.map(box => box.y+box.height))+24
  const width = maxX-minX
  const height = maxY-minY
  const padding = 30
  const usableHeight = size.height-65
  camera.scale = Math.max(.18, Math.min(1.12,(size.width-padding)/width,usableHeight/height))
  camera.x = Math.round((size.width-width*camera.scale)/2-minX*camera.scale)
  camera.y = Math.round(44+(usableHeight-height*camera.scale)/2-minY*camera.scale)
}
function zoom(factor: number, at?: Point) {
  const focus = at ?? { x:size.width/2,y:size.height/2 }
  const scale = Math.max(.18,Math.min(2.2,camera.scale*factor))
  const ratio = scale/camera.scale
  camera.x = focus.x-(focus.x-camera.x)*ratio
  camera.y = focus.y-(focus.y-camera.y)*ratio
  camera.scale = scale
}
function local(event: { clientX: number; clientY: number }): Point {
  const bounds = viewport.value!.getBoundingClientRect()
  return { x:(event.clientX-bounds.left-camera.x)/camera.scale, y:(event.clientY-bounds.top-camera.y)/camera.scale }
}
function panelPoint(): Point {
  return { x:(size.width*.55-camera.x)/camera.scale, y:(size.height*.76-camera.y)/camera.scale }
}
function toggleFitOnLoad() {
  if (!viewport.value) return
  size.width = viewport.value.clientWidth
  size.height = viewport.value.clientHeight
  fit()
  initialized = true
}
onMounted(() => {
  if (!viewport.value) return
  observer = new ResizeObserver(() => {
    if (!viewport.value) return
    const width = viewport.value.clientWidth
    const height = viewport.value.clientHeight
    if (!initialized || Math.abs(width-size.width) > 40) toggleFitOnLoad()
    else Object.assign(size,{ width,height })
  })
  observer.observe(viewport.value)
  toggleFitOnLoad()
})
onUnmounted(() => observer?.disconnect())
defineExpose({ fit, panelPoint })

function positionOf(id: string) {
  const box = boxes.value.get(id)!
  return { left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px' }
}
function portStyle(id: string, side: Side) {
  const box = boxes.value.get(id)!
  const point = anchor(box,side)
  return { left:(point.x-box.x)+'px',top:(point.y-box.y)+'px' }
}
function activePort(id: string, side: Side) {
  return edges.value.some(edge => (edge.id === id && edge.ports.from === side) || (edge.target === id && edge.ports.to === side))
}
function iconFor(step: Step) {
  return icons[props.kindOf(step) as keyof typeof icons] ?? icons[stepType(step) as keyof typeof icons] ?? CircleDot
}
function subtitle(step: Step) {
  const type = stepType(step)
  if (type === 'goto') return '→ '+(str(step.target) || 'Выберите целевой шаг')
  if (type === 'iterator') return list(step.steps).length+' шагов · '+str(step.items,'список')
  if (type === 'parallel') return list(step.activities).length+' Activity'
  if (props.kindOf(step) === 'http-iterator') return 'Итерация HTTP · '+str(step.activity)
  if (type === 'wait') return str(step.timeout) || 'Ожидание сигнала'
  return str(step.activity) || str(step.workflow) || str(step.condition) || stepName(step)
}
function groupAt(point: Point, except?: string) {
  return all.value.findLast(step => {
    const id = props.idFor(step)
    if (id === except || stepType(step) !== 'parallel') return false
    const box = boxes.value.get(id)
    return box && point.x >= box.x && point.x <= box.x+box.width && point.y >= box.y && point.y <= box.y+box.height
  })
}
function setContact(event: DragEvent) {
  const target = event.target instanceof Element ? event.target : null
  const group = groupAt(local(event))
  hoverGroup.value = group ? props.idFor(group) : null
  hoverEdge.value = !group ? target?.closest<HTMLElement>('[data-after]')?.dataset.after ?? null : null
}
function dragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes(componentDrag)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dropping.value = true
  setContact(event)
}
function clearDrop() {
  hoverGroup.value = null
  hoverEdge.value = null
  dropping.value = false
}
function drop(event: DragEvent) {
  const key = event.dataTransfer?.getData(componentDrag)
  if (!key) return
  event.preventDefault()
  setContact(event)
  emit('palette',key,local(event),hoverGroup.value ?? undefined,hoverEdge.value ?? undefined)
  clearDrop()
}
function leave(event: DragEvent) {
  if (event.relatedTarget instanceof Node && viewport.value?.contains(event.relatedTarget)) return
  clearDrop()
}

function down(event: PointerEvent) {
  if (event.button !== 0 || !(event.target instanceof Element) || !viewport.value || action) return
  if (event.target.closest('[data-canvas-control], [data-edge-button], [data-branch], [data-toggle], [data-child]')) return
  const port = event.target.closest<HTMLElement>('[data-port]')
  if (port && port.dataset.direction === 'in') return
  const element = event.target.closest<HTMLElement>('[data-node]')
  const id = element?.dataset.node
  const step = id && all.value.find(item => props.idFor(item) === id)
  const memberButton = event.target.closest<HTMLElement>('[data-member]')
  const member = memberButton && step && list(step.activities).find(item => props.idFor(item) === memberButton.dataset.member)
  const client = { x:event.clientX,y:event.clientY }
  let kind: PointerAction['kind'] = 'pan'
  let origin: Point = { x:camera.x,y:camera.y }
  let output: Port | undefined
  if (port && id) {
    kind = 'port'
    output = { id,side:port.dataset.port as Side }
  } else if (member && step) {
    kind = 'member'
    emit('select',member,step)
  } else if (step && id && boxes.value.has(id)) {
    kind = 'node'
    origin = boxes.value.get(id)!
    emit('select',step)
  }
  action = { id:event.pointerId,kind,origin,client,node:member ? props.idFor(member) : id,owner:member ? id : undefined,port:output,moved:false }
  viewport.value.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!action || action.id !== event.pointerId) return
  const dx = event.clientX-action.client.x
  const dy = event.clientY-action.client.y
  if (!action.moved && Math.hypot(dx,dy) < 4) return
  action.moved = true
  if (action.kind === 'pan') {
    camera.x = action.origin.x+dx
    camera.y = action.origin.y+dy
  } else if (action.kind === 'node' && action.node) {
    props.positions.set(action.node,{ x:action.origin.x+dx/camera.scale,y:action.origin.y+dy/camera.scale })
    if (!attached.value.has(action.node)) {
      const group = groupAt(local(event),action.node)
      hoverGroup.value = group ? props.idFor(group) : null
    }
  } else if (action.kind === 'port' && action.port) {
    pending.value = action.port
    cursor.value = local(event)
  } else if (action.kind === 'member') {
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-member]')
    hoverMember.value = target?.closest<HTMLElement>('[data-node]')?.dataset.node === action.owner
      ? target?.dataset.member ?? null : null
  }
}
function up(event: PointerEvent) {
  if (!action || action.id !== event.pointerId) return
  const done = action
  action = undefined
  if (done.kind === 'port' && done.port) {
    const hit = document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-port][data-direction="in"]')
    if (done.moved) {
      const to = hit?.closest<HTMLElement>('[data-node]')?.dataset.node
      if (to && hit?.dataset.port) emit('connect',done.port.id,to,{ from:done.port.side,to:hit.dataset.port as Side })
      pending.value = null
    } else pending.value = pending.value?.id === done.port.id && pending.value.side === done.port.side ? null : done.port
    cursor.value = null
  } else if (done.kind === 'node' && done.moved && done.node && hoverGroup.value)
    emit('nest',done.node,hoverGroup.value)
  else if (done.kind === 'member' && done.moved && done.owner && done.node && hoverMember.value)
    emit('reorder',done.owner,done.node,hoverMember.value)
  else if (!done.moved && done.node && (done.kind === 'node' || done.kind === 'member')) {
    if (done.owner) {
      const owner = all.value.find(step => props.idFor(step) === done.owner)
      const member = list(owner?.activities).find(step => props.idFor(step) === done.node)
      if (member && owner) emit('edit',member,owner)
    } else {
      const step = all.value.find(item => props.idFor(item) === done.node)
      if (step) emit('edit',step)
    }
  } else if (done.kind === 'pan' && !done.moved) {
    pending.value = null
    emit('select',null)
  }
  hoverMember.value = null
  clearDrop()
}
function cancel() {
  action = undefined
  pending.value = null
  cursor.value = null
  hoverMember.value = null
  clearDrop()
}
function onPortClick(event: MouseEvent, id: string, side: Side) {
  if (side === 'left' || side === 'top') {
    if (pending.value) emit('connect',pending.value.id,id,{ from:pending.value.side,to:side })
    pending.value = null
  } else if (event.detail === 0) pending.value = { id,side }
}
function wheel(event: WheelEvent) {
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  const rectangle = viewport.value!.getBoundingClientRect()
  zoom(event.deltaY > 0 ? .88 : 1.14,{ x:event.clientX-rectangle.left,y:event.clientY-rectangle.top })
}
</script>

<template>
  <section
    ref="viewport"
    class="graph-viewport"
    :class="{ 'is-dropping': dropping }"
    aria-label="Полотно сценария"
    :style="{ '--grid-step': 20*camera.scale+'px', '--grid-x': camera.x+'px', '--grid-y': camera.y+'px' }"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @wheel="wheel"
    @dragover="dragOver" @dragleave="leave" @drop="drop" @keydown.esc="cancel"
  >
    <div class="graph-tools" data-canvas-control>
      <button class="icon-button" aria-label="Уменьшить масштаб" @click="zoom(.84)"><Minus :size="15" /></button>
      <span>{{ Math.round(camera.scale*100) }}%</span>
      <button class="icon-button" aria-label="Увеличить масштаб" @click="zoom(1.2)"><Plus :size="15" /></button>
      <button class="icon-button fit-button" aria-label="Вписать граф" title="Вписать граф" @click="fit"><Maximize :size="15" /></button>
    </div>
    <div v-if="!all.length" class="graph-empty"><Workflow :size="32" /><p>Перетащите компонент из ленты</p></div>
    <div class="graph-world" :style="{ transform: 'translate('+camera.x+'px,'+camera.y+'px) scale('+camera.scale+')' }">
      <svg class="graph-edges" aria-hidden="true">
        <g v-for="edge of edges" :key="edge.id+'|'+edge.target">
          <path class="graph-edge" :class="{ 'is-drop': hoverEdge === edge.id }" :d="edge.path" :data-from="edge.id" :data-to="edge.target" :data-sides="edge.ports.from+'-'+edge.ports.to" />
          <path class="graph-edge-hit" :d="edge.path" :data-after="edge.id" />
        </g>
        <defs>
          <marker :id="gotoMarker" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" class="goto-arrow" />
          </marker>
        </defs>
        <g v-for="jump in jumps" :key="jump.key">
          <path class="graph-goto" :data-goto="jump.name" :data-source="jump.source"
            :d="jump.path" :marker-end="'url(#'+gotoMarker+')'" />
          <text class="goto-label" :x="jump.labelX" :y="jump.labelY" text-anchor="end">{{ jump.label }}</text>
        </g>
        <path v-if="ghost" class="graph-ghost" :d="ghost" />
      </svg>
      <button
        v-for="edge of edges" :key="'insert-'+edge.id" class="edge-insert" data-edge-button
        :data-after="edge.id" aria-label="Вставить компонент" title="Вставить компонент"
        :style="{ left:edge.midpoint.x+'px',top:edge.midpoint.y+'px' }"
        @click="emit('insert',edge.id,edge.midpoint)"
      ><Plus :size="12" /></button>
      <article
        v-for="step of all" :key="idFor(step)"
        class="graph-node" :class="[
          'node-'+kindOf(step),
          { 'is-selected':selected === idFor(step), 'is-draft':!attached.has(idFor(step)),
            'is-expanded':expanded.has(idFor(step)), 'is-drop':hoverGroup === idFor(step) },
        ]"
        :data-node="idFor(step)" :data-step="stepName(step)" :style="positionOf(idFor(step))"
      >
        <button class="node-main" :aria-pressed="selected === idFor(step)" @click="$event.detail === 0 && emit('edit',step,undefined,true)" @dblclick="stepType(step) === 'subflow' && emit('subflow',step)">
          <span class="node-icon"><component :is="iconFor(step)" :size="20" /></span>
          <span class="node-label"><strong>{{ labelStep(step) }}</strong><small>{{ subtitle(step) }}</small></span>
        </button>
        <button
          v-if="stepType(step) === 'parallel'" class="node-toggle" data-toggle
          :aria-label="(expanded.has(idFor(step)) ? 'Свернуть ' : 'Раскрыть ')+labelStep(step)"
          :aria-expanded="expanded.has(idFor(step))" @click="emit('expand',step)"
        ><ChevronUp v-if="expanded.has(idFor(step))" :size="15" /><ChevronDown v-else :size="15" /></button>
        <button v-if="stepType(step) === 'iterator'" class="node-toggle" data-child aria-label="Открыть тело итератора" @click="emit('iterator',step)">
          <Repeat2 :size="15" />
        </button>
        <button v-if="stepType(step) === 'subflow'" class="node-toggle" data-child aria-label="Открыть подпроцесс" @click="emit('subflow',step)">
          <Workflow :size="15" />
        </button>
        <div v-if="stepType(step) === 'parallel' && expanded.has(idFor(step))" class="node-members" aria-label="Параллельные активности">
          <button
            v-for="member of list(step.activities)" :key="idFor(member)"
            class="node-member" :class="['node-'+kindOf(member),{ 'is-over':hoverMember === idFor(member) }]"
            :aria-pressed="selected === idFor(member)" :data-member="idFor(member)" :data-activity="member.activity"
            @click="$event.detail === 0 && emit('edit',member,step,true)"
          >
            <span class="node-icon"><component :is="iconFor(member)" :size="16" /></span>
            <span class="node-label"><strong>{{ labelStep(member) }}</strong><small>{{ str(member.activity) }}</small></span>
          </button>
          <div v-if="!list(step.activities).length" class="node-empty">Перетащите Activity сюда</div>
        </div>
        <div v-if="stepType(step) === 'conditional'" class="node-branches">
          <button
            v-for="route of branches(step)" :key="idFor(route.data)" class="branch-pill"
            data-branch :class="{ 'has-goto': branchTarget(route.data) }"
            :title="branchTarget(route.data) ? route.label+' → '+branchTarget(route.data) : route.label" @click="emit('branch',step,route.data,route.label)"
          >{{ route.label }}<span v-if="branchTarget(route.data)" aria-hidden="true"> ↪</span></button>
        </div>
        <button
          v-for="side of sides" :key="side" class="node-port"
          :class="{ 'is-used':activePort(idFor(step),side), 'is-pending':pending?.id === idFor(step) && pending.side === side }"
          :data-port="side" :data-direction="side === 'left' || side === 'top' ? 'in' : 'out'"
          :aria-label="(side === 'left' || side === 'top' ? 'Вход ' : 'Выход ')+sideNames[side]+' · '+labelStep(step)"
          :style="portStyle(idFor(step),side)" @click="onPortClick($event,idFor(step),side)"
        />
      </article>
    </div>
    <span v-if="pending && !cursor" class="graph-tip" data-canvas-control>Выберите вход другого узла</span>
  </section>
</template>
