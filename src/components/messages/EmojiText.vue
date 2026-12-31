<script setup lang="ts">
import { computed } from 'vue'; // 正文变化时重新拆分白名单图案。
import { getEmojiToken, getEmojiUrl, splitEmojiSegments } from '@/features/lan/emojiCatalog'; // 仅使用随包资源，并以无前缀名称提供图片替代文本。

const props = defineProps<{
  text: string; // 已经过行内格式分段的原始纯文本。
}>(); // 不接收消息提供的图片地址。

/** 无参数派生回调；返回当前文本中的普通字符和可信表情，不改变正文。 */
const segmentList = computed(() => splitEmojiSegments(props.text)); // 未知表情标记保持可读文字。
</script>

<template>
  <template v-for="(segment, index) in segmentList" :key="index">
    <!-- 只有本机索引中的图案才允许渲染 img；其他文本始终由 Vue 转义。 -->
    <img
      v-if="segment.emoji"
      class="lan-inline-emoji"
      :src="getEmojiUrl(segment.emoji)"
      :alt="getEmojiToken(segment.emoji)"
      :title="segment.emoji.name"
      :draggable="false"
      decoding="async"
    />
    <template v-else>{{ segment.text }}</template>
  </template>
</template>

<style scoped>
.lan-inline-emoji {
  display: inline-block; /* 表情与同一行的文字共同排版。 */
  width: 22px; /* 与参考消息中的行内小表情保持适中比例。 */
  height: 22px; /* 保持图案正方形，不拉伸。 */
  object-fit: contain; /* 保留 PNG 的原始透明边缘。 */
  vertical-align: text-bottom; /* 表情底边与相邻文字对齐。 */
}
</style>
