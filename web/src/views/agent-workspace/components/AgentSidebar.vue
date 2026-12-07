<script setup lang="ts">
import { ChatDotRound } from "@element-plus/icons-vue";
import Button from "@/components/Button.vue";
import Input from "@/components/Input.vue";
import Select from "@/components/Select.vue";
import { formatDateTime } from "@/utils/format";
import type {
  AgentExecution,
  AgentSession,
  AvailableAgentApp,
} from "@/api/agentWorkspace";
import AgentDebugPanel from "./AgentDebugPanel.vue";

const props = defineProps<{
  debug: boolean;
  currentApp?: AvailableAgentApp | null;
  currentAppInitial: string;
  agentOptions: Array<{ value: string; text: string }>;
  /** 智能体选择 / 新建会话按钮共用的禁用条件 */
  controlsDisabled: boolean;
  searchDisabled: boolean;
  sessions: AgentSession[];
  activeSessionId?: number | null;
  debugRevision: number;
  debugPanelBusy: boolean;
  executions: AgentExecution[];
}>();

const emit = defineEmits<{
  (event: "update:selectedAgentId", value: string | null): void;
  (event: "update:sessionKeyword", value: string): void;
  (event: "switch-agent"): void;
  (event: "new-session"): void;
  (event: "search"): void;
  (event: "select-session", session: AgentSession): void;
  (event: "refresh-debug"): void;
}>();

const selectedAgentId = defineModel<string | null>("selectedAgentId", {
  default: null,
});
const sessionKeyword = defineModel<string>("sessionKeyword", {
  default: "",
});
</script>

<template>
  <div class="agent-workspace__sidebar-inner">
    <div class="agent-workspace__agent-picker">
      <div class="agent-workspace__avatar is-sidebar">
        {{ currentAppInitial }}
      </div>
      <div class="agent-workspace__agent-select">
        <span>当前智能体</span>
        <Select
          v-model="selectedAgentId"
          class="agent-workspace__selector"
          :options="agentOptions"
          :clearable="false"
          :filterable="false"
          :disabled="controlsDisabled"
          @change="emit('switch-agent')"
        />
        <small :title="currentApp?.responsibility">
          {{ currentApp?.responsibility }}
        </small>
      </div>
    </div>

    <div class="agent-workspace__session-actions">
      <Button
        class="agent-workspace__new-chat"
        type="primary"
        icon="Plus"
        :disabled="controlsDisabled"
        @click="emit('new-session')"
        >{{ debug ? "新建调试会话" : "开启新对话" }}</Button
      >
      <Input
        v-if="!debug"
        v-model="sessionKeyword"
        mode="search"
        placeholder="搜索历史对话"
        :disabled="searchDisabled"
        @search="emit('search')"
      />
    </div>

    <AgentDebugPanel
      v-if="debug && currentApp"
      :app="currentApp"
      :executions="executions"
      :revision="debugRevision"
      :busy="debugPanelBusy"
      @refresh="emit('refresh-debug')"
    />
    <div v-if="!debug" class="agent-workspace__history-title">
      <span>最近对话</span>
      <span>{{ sessions.length }}</span>
    </div>
    <div v-if="!debug" class="agent-workspace__sessions">
      <button
        v-for="session in sessions"
        :key="session.id"
        class="agent-workspace__session"
        :class="{ 'is-active': activeSessionId === session.id }"
        type="button"
        @click="emit('select-session', session)"
      >
        <el-icon class="agent-workspace__session-icon">
          <ChatDotRound />
        </el-icon>
        <span class="agent-workspace__session-content">
          <strong>{{ session.title }}</strong>
          <span>{{ session.lastMessage || "开始一段新的对话" }}</span>
          <time>{{ formatDateTime(session.updatedAt) }}</time>
        </span>
      </button>
      <div v-if="!sessions.length" class="agent-workspace__history-empty">
        暂无历史对话
      </div>
    </div>
  </div>
</template>

<style scoped>
.agent-workspace__sidebar-inner {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}
.agent-workspace__agent-picker {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin: 14px 12px 12px;
  padding: 12px;
  border: 1px solid #dde5ef;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 4px 14px rgb(31 35 41 / 5%);
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}
.agent-workspace__agent-picker:focus-within {
  border-color: #8cc5ff;
  box-shadow: 0 6px 18px rgb(64 158 255 / 12%);
}
.agent-workspace__avatar {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  border-radius: 13px;
  background: linear-gradient(145deg, #79bbff, #409eff);
  box-shadow: 0 6px 16px rgb(64 158 255 / 24%);
}
.agent-workspace__avatar.is-sidebar {
  width: 42px;
  height: 42px;
  margin-top: 3px;
  flex-basis: 42px;
}
.agent-workspace__agent-select {
  min-width: 0;
  flex: 1;
}
.agent-workspace__agent-select > span {
  display: block;
  margin-bottom: 3px;
  color: #697386;
  font-size: 11px;
  font-weight: 500;
}
.agent-workspace__agent-select > small {
  display: block;
  margin-top: 3px;
  overflow: hidden;
  color: #7c8592;
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-workspace__selector {
  width: 100%;
  font-weight: 600;
}
.agent-workspace__selector :deep(.select__control) {
  min-height: 30px;
  border: 1px solid #e1e7ef;
  border-radius: 8px;
  background: #f7faff;
}
.agent-workspace__selector.is-opened :deep(.select__control) {
  border-color: #79bbff;
  background: #fff;
}
.agent-workspace__selector :deep(.select__input) {
  height: 28px;
  padding-left: 9px;
  color: #1f2937;
  font-size: 15px;
}
.agent-workspace__session-actions {
  display: grid;
  gap: 10px;
  padding: 0 14px 18px;
}
.agent-workspace__session-actions :deep(.agent-workspace__new-chat) {
  width: 100%;
  height: 40px;
  border-radius: 10px;
}
.agent-workspace__session-actions :deep(.el-input__wrapper) {
  border-radius: 9px;
  background: #fff;
  box-shadow: 0 0 0 1px #e7e9ee inset;
}
.agent-workspace__history-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 18px 9px;
  color: #909399;
  font-size: 12px;
  font-weight: 600;
}
.agent-workspace__history-title span:last-child {
  min-width: 22px;
  padding: 1px 7px;
  text-align: center;
  border-radius: 999px;
  background: #ebeef3;
}
.agent-workspace__sessions {
  min-height: 0;
  padding: 0 9px 16px;
  flex: 1;
  overflow-y: auto;
}
.agent-workspace__session {
  display: flex;
  width: 100%;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 4px;
  padding: 11px 10px;
  text-align: left;
  border: 0;
  border-radius: 10px;
  background: transparent;
  cursor: pointer;
  transition:
    background-color 0.2s,
    box-shadow 0.2s;
}
.agent-workspace__session:hover {
  background: #eef0f4;
}
.agent-workspace__session.is-active {
  background: #fff;
  box-shadow: 0 4px 14px rgb(31 35 41 / 8%);
}
.agent-workspace__session-icon {
  margin-top: 2px;
  flex: 0 0 auto;
  color: #909399;
  font-size: 17px;
}
.agent-workspace__session.is-active .agent-workspace__session-icon {
  color: #409eff;
}
.agent-workspace__session-content {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}
.agent-workspace__session strong,
.agent-workspace__session span,
.agent-workspace__session time {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-workspace__session strong {
  color: #303133;
  font-size: 13px;
  font-weight: 600;
}
.agent-workspace__session-content > span,
.agent-workspace__session time {
  color: #a0a3aa;
  font-size: 11px;
}
.agent-workspace__history-empty {
  padding: 36px 12px;
  color: #a8abb2;
  font-size: 12px;
  text-align: center;
}
</style>
