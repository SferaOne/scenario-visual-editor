<script setup lang="ts">
import type { CatalogField, ConnectionSettings } from '../utils/connections'

defineProps<{ fields: CatalogField[]; values: ConnectionSettings }>()
const emit = defineEmits<{ field: [key: string, value: string | number | boolean] }>()

function change(field: CatalogField, event: Event) {
  const input = event.target as HTMLInputElement
  if (field.type === 'checkbox') emit('field',field.name,input.checked)
  else if (field.type === 'number' && input.value !== '') emit('field',field.name,input.valueAsNumber)
  else emit('field',field.name,input.value)
}
</script>

<template>
  <div class="catalog-fields">
    <label v-for="field in fields" :key="field.name">
      {{ field.label }}
      <select v-if="field.options" :required="field.required" :value="values[field.name] ?? ''" @change="change(field,$event)">
        <option value="">Выберите</option>
        <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
      </select>
      <input v-else-if="field.type === 'checkbox'" type="checkbox" :checked="values[field.name] === true" @change="change(field,$event)">
      <input v-else :type="field.type ?? 'text'" :required="field.required" :value="values[field.name] ?? ''"
             :min="field.type === 'number' ? (field.min ?? 1) : undefined" :max="field.max"
             :pattern="field.pattern" :aria-invalid="field.pattern && values[field.name] && !new RegExp('^'+field.pattern+'$').test(String(values[field.name])) ? 'true' : undefined"
             maxlength="2000" @input="change(field,$event)">
    </label>
  </div>
</template>
