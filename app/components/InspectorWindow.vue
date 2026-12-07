<script setup lang="ts">
import { ChevronDown, ChevronUp, Grip, Maximize, Minimize, X } from '@lucide/vue'
import type { Point } from '../utils/scenario'

const props = defineProps<{ open: boolean; contentKey: string }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement>()
const titleBar = ref<HTMLElement>()
const body = ref<HTMLElement>()
const collapsed = ref(false)
const maximized = ref(false)
const position = ref<Point>()
const dragging = ref(false)
const titleId = useId()
let pointer: {id:number;start:Point;origin:Point} | undefined

const style = computed(() => position.value ? {
  '--activity-left': position.value.x+'px',
  '--activity-top': position.value.y+'px',
} : undefined)

function constrain(point: Point) {
  if (!panel.value || !titleBar.value) return point
  const gap = 8
  const {clientWidth,clientHeight} = document.documentElement
  const height = panel.value.offsetHeight
  return {
    x:Math.max(gap, Math.min(point.x, clientWidth-panel.value.offsetWidth-gap)),
    y:Math.max(gap, Math.min(point.y, clientHeight-height-gap)),
  }
}
function recheck() {
  if (props.open && position.value && (!maximized.value || collapsed.value)) position.value = constrain(position.value)
}
function collapse() {
  collapsed.value = !collapsed.value
  nextTick(recheck)
}
function maximize() {
  if (collapsed.value) {
    collapsed.value = false
    maximized.value = true
  } else maximized.value = !maximized.value
  nextTick(recheck)
}
function toggleFromTitle(event: MouseEvent) {
  if (!(event.target as Element).closest('button')) collapse()
}
function start(event: PointerEvent) {
  if ((maximized.value && !collapsed.value) || event.button !== 0 || !event.isPrimary || !panel.value || !titleBar.value) return
  const target = event.target as Element
  const button = target.closest('button')
  if (button && !button.classList.contains('inspector-grip')) return
  const {left,top} = panel.value.getBoundingClientRect()
  pointer = { id:event.pointerId, start:{x:event.clientX,y:event.clientY}, origin:{x:left,y:top} }
  titleBar.value.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!pointer || event.pointerId !== pointer.id) return
  const dx = event.clientX-pointer.start.x
  const dy = event.clientY-pointer.start.y
  if (!dragging.value && Math.hypot(dx,dy) < 3) return
  dragging.value = true
  position.value = constrain({x:pointer.origin.x+dx,y:pointer.origin.y+dy})
}
function finish(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return
  pointer = undefined
  dragging.value = false
}
function moveWithKeys(event: KeyboardEvent) {
  if (!panel.value || (maximized.value && !collapsed.value)) return
  const deltas: Record<string,Point> = {
    ArrowLeft:{x:-20,y:0}, ArrowRight:{x:20,y:0}, ArrowUp:{x:0,y:-20}, ArrowDown:{x:0,y:20},
  }
  const delta = deltas[event.key]
  if (!delta) return
  event.preventDefault()
  const {left,top} = panel.value.getBoundingClientRect()
  position.value = constrain({x:left+delta.x,y:top+delta.y})
}
function escape(event: KeyboardEvent) {
  if (event.defaultPrevented || (event.target as Element).closest('dialog[open]')) return
  event.stopPropagation()
  emit('close')
}
function focus() {
  panel.value?.focus({preventScroll:true})
}
watch(() => props.open, open => {
  if (!open) return
  position.value = undefined
  collapsed.value = false
  maximized.value = false
})
onMounted(() => window.addEventListener('resize',recheck))
onUnmounted(() => window.removeEventListener('resize',recheck))
defineExpose({
  focus,
  scrollToTop: () => body.value?.scrollTo({top:0}),
  hasInvalidInput: () => !!body.value?.querySelector('[aria-invalid="true"]'),
})
</script>

<template>
  <section v-show="open" ref="panel" class="inspector-window" :style="style" role="dialog" :aria-labelledby="titleId"
    :class="{'is-collapsed':collapsed,'is-maximized':maximized && !collapsed,'is-dragging':dragging}" tabindex="-1"
    @keydown.esc="escape">
    <header ref="titleBar" class="inspector-window-bar" @pointerdown="start" @pointermove="move" @pointerup="finish"
      @pointercancel="finish" @lostpointercapture="finish" @dblclick="toggleFromTitle">
      <button class="icon-button inspector-grip" aria-label="Переместить окно стрелками" title="Перетащить окно"
        :disabled="maximized && !collapsed" @keydown="moveWithKeys"><Grip :size="17" /></button>
      <div :id="titleId" class="inspector-window-title"><slot name="title" /></div>
      <div class="inspector-window-actions">
        <button class="icon-button" :aria-expanded="!collapsed"
          :aria-label="collapsed ? 'Развернуть свойства' : 'Свернуть до заголовка'"
          :title="collapsed ? 'Развернуть свойства' : 'Свернуть до заголовка'" @click="collapse">
          <ChevronDown v-if="collapsed" :size="17" /><ChevronUp v-else :size="17" />
        </button>
        <button class="icon-button" :aria-label="maximized && !collapsed ? 'Восстановить размер' : 'На весь экран'"
          :title="maximized && !collapsed ? 'Восстановить размер' : 'На весь экран'" @click="maximize">
          <Minimize v-if="maximized && !collapsed" :size="16" /><Maximize v-else :size="16" />
        </button>
        <button class="icon-button" aria-label="Закрыть свойства" title="Закрыть свойства" @click="emit('close')">
          <X :size="18" />
        </button>
      </div>
    </header>
    <div v-show="!collapsed" :key="contentKey" ref="body" class="inspector-window-body"><slot /></div>
    <footer v-show="!collapsed" class="inspector-window-footer"><slot name="footer" /></footer>
  </section>
</template>
