<script setup lang="ts">
import type { OperationField } from '../utils/activity-forms'
import { str } from '../utils/scenario'

const props = defineProps<{ field: OperationField; value?: unknown }>()
const emit = defineEmits<{ value: [data: unknown] }>()
const invalid = ref(false)

watch(() => props.value, () => { invalid.value = false })

function change(event: Event) {
  const input = event.target as HTMLInputElement
  if (props.field.input === 'boolean') {
    emit('value',input.value === '' ? undefined : input.value === 'true')
    return
  }
  if (props.field.input === 'integer' && (input.validity.badInput || input.value !== '')) {
    if (!input.validity.valid || !Number.isSafeInteger(input.valueAsNumber)) {
      invalid.value = true
      return
    }
    emit('value',input.valueAsNumber)
  } else {
    emit('value',input.value || undefined)
  }
  invalid.value = false
}
</script>

<template>
  <InspectorYamlField v-if="field.input === 'yaml' || field.input === 'map'" :label="field.label"
    :map-only="field.input === 'map'" :value="value" @value="emit('value',$event)" />
  <label v-else-if="field.input === 'select' || field.input === 'boolean'" class="property-row">
    <span>{{ field.label }}</span>
    <select :value="String(value ?? '')" @change="change">
      <option value="">По умолчанию</option>
      <template v-if="field.input === 'boolean'">
        <option value="true">Да</option><option value="false">Нет</option>
      </template>
      <option v-for="option of field.options" :key="option" :value="option">{{ option }}</option>
    </select>
  </label>
  <label v-else class="property-row">
    <span>{{ field.label }}</span>
    <input :value="field.input === 'integer' ? value as number | undefined : str(value)"
      :type="field.input === 'integer' ? 'number' : 'text'" :min="field.min"
      :list="field.input === 'schema' ? 'schema-options' : undefined"
      :aria-invalid="invalid" @change="change">
    <small v-if="invalid" class="field-error" role="alert">Укажите целое число от {{ field.min }}.</small>
  </label>
</template>
