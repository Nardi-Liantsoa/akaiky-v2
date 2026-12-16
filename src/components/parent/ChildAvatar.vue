<script setup lang="ts">
import { computed } from 'vue'
import { colorToken, initial, initials2, type AvatarColor } from '../../lib/avatar'

const props = withDefaults(defineProps<{ name: string, color: AvatarColor, size?: number, letters?: 1 | 2 }>(), { size: 40, letters: 1 })
const style = computed(() => ({ background: colorToken(props.color), width: `${props.size}px`, height: `${props.size}px`, fontSize: `${props.size * (props.letters === 2 ? 0.38 : 0.45)}px` }))
const text = computed(() => props.letters === 2 ? initials2(props.name) : initial(props.name))
</script>

<template>
  <span class="avatar" :style="style" aria-hidden="true">{{ text }}</span>
</template>

<style scoped>
.avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: var(--on-color);
  font-weight: 900;
  line-height: 1;
}
</style>
