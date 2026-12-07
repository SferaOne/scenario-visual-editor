<script setup lang="ts">
import { isMap, parseValue, yamlText } from '../utils/scenario'

const props = defineProps<{ label: string; value?: unknown; mapOnly?: boolean; rows?: number }>()
const emit = defineEmits<{ value: [data: unknown] }>()
const source = ref('')
const error = ref('')
watch(() => props.value, value => {
  source.value = yamlText(value).trimEnd()
  error.value = ''
},{immediate:true})

function save() {
  try {
    const value = source.value.trim() ? parseValue(source.value) : undefined
    if (props.mapOnly && value !== undefined && !isMap(value)) throw new Error('Ожидался YAML-объект.')
    error.value = ''
    emit('value',value)
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure)
  }
}
</script>

<template>
  <label class="property-field">
    <span>{{ label }}</span>
    <textarea v-model="source" spellcheck="false" :rows="rows ?? 3" :aria-invalid="Boolean(error)" @change="save" />
    <span v-if="error" class="field-error" role="alert">{{ error }}</span>
  </label>
</template>
