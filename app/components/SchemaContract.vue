<script setup lang="ts">
import { schemaFields } from '../utils/schema'

const props = defineProps<{ title: string; name?: string; schema?: unknown; binding?: string }>()
const fields = computed(() => schemaFields(props.schema))
</script>

<template>
  <section class="schema-contract">
    <h3>{{ title }}</h3>
    <code v-if="name">{{ name }}</code>
    <code v-if="binding" class="schema-binding">{{ binding }}</code>
    <p v-if="schema === undefined" class="field-error">{{ name ? 'Схема отсутствует в комплекте' : 'Выберите схему в свойствах' }}</p>
    <table v-else :aria-label="title">
      <thead><tr><th>Путь</th><th>Тип или значение</th><th>Наличие</th></tr></thead>
      <tbody>
        <tr v-for="(field,index) of fields" :key="index">
          <td><code>{{ field.path }}</code></td><td>{{ field.type }}</td><td>{{ field.presence }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
