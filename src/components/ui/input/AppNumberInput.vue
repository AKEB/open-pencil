<script setup lang="ts">
const value = defineModel<number>({ required: true })

// Clearing the field while typing must never put an empty string in the document.
function update(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) value.value = input.valueAsNumber
}

function restore(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  if (!input.value) input.value = String(value.value)
}
</script>

<template>
  <input type="number" :value="value" @input="update" @blur="restore" />
</template>
