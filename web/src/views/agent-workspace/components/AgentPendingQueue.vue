<script setup lang="ts">
import Button from "@/components/Button.vue";

type PendingMessageStatus = "queued" | "sending" | "failed";

interface PendingAgentMessage {
  image?: unknown;
  textModel?: string;
  id: number;
  sessionId: number;
  content: string;
  clientMessageId: string;
  requestId: string;
  status: PendingMessageStatus;
  errorMessage?: string;
  createdAt: string;
}

defineProps<{
  items: PendingAgentMessage[];
}>();

const emit = defineEmits<{
  (event: "retry", clientMessageId: string): void;
  (event: "cancel", clientMessageId: string): void;
}>();

function statusText(status: PendingMessageStatus) {
  if (status === "failed") return "发送失败";
  return "待发送";
}
</script>

<template>
  <div v-if="items.length" class="agent-workspace__queue">
    <div
      v-for="item in items"
      :key="item.clientMessageId"
      class="agent-workspace__queue-item"
      :class="`is-${item.status}`"
    >
      <span class="agent-workspace__queue-status">
        {{ statusText(item.status) }}
      </span>
      <span class="agent-workspace__queue-content" :title="item.content">
        {{ item.content }}
      </span>
      <Button
        v-if="item.status === 'failed'"
        link
        type="primary"
        size="small"
        icon="RefreshRight"
        :confirm="false"
        @click="emit('retry', item.clientMessageId)"
        >重试</Button
      >
      <Button
        link
        type="info"
        size="small"
        icon="Close"
        :confirm="false"
        @click="emit('cancel', item.clientMessageId)"
        >取消</Button
      >
    </div>
  </div>
</template>

<style scoped>
.agent-workspace__queue {
  display: grid;
  gap: 6px;
  max-height: 132px;
  padding: 10px 12px 0;
  overflow-y: auto;
}
.agent-workspace__queue-item {
  display: flex;
  min-width: 0;
  min-height: 34px;
  align-items: center;
  gap: 8px;
  padding: 5px 6px 5px 10px;
  color: #606266;
  font-size: 12px;
  border-radius: 9px;
  background: #f5f7fa;
}
.agent-workspace__queue-item.is-failed {
  background: #fef0f0;
}
.agent-workspace__queue-status {
  flex: 0 0 auto;
  color: #909399;
  font-weight: 600;
}
.agent-workspace__queue-item.is-failed .agent-workspace__queue-status {
  color: #f56c6c;
}
.agent-workspace__queue-content {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-workspace__queue-item :deep(.el-button) {
  min-height: 24px;
  padding: 2px 4px;
}
</style>
