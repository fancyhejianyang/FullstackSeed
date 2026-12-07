import { onBeforeUnmount, ref } from 'vue';

/**
 * 下拉面板在滚动容器里会"跟着按钮走"：按钮被滚出卡片后，面板还悬在页面上方压住页头。
 *
 * 这里在滚动容器滚动时，把已经展开的下拉收起来（靠给 el-select 换 key 重新挂载）。
 * 只有真的有下拉展开时才换 key，所以正常滚动没有额外开销。
 *
 * 用法：
 *   const { resetToken, attach, onVisibleChange } = useCollapseSelectOnScroll();
 *   onMounted(() => { attach(rootEl.value?.closest('.pane-form')); attach(scrollEl.value); });
 *   <el-select :key="`${rule.pid}-${resetToken}`" @visible-change="(v) => onVisibleChange(rule.pid, v)" />
 */
export function useCollapseSelectOnScroll() {
  /** 换 key 用：只有在有下拉展开且发生滚动时才自增 */
  const resetToken = ref(0);
  /** 当前展开的下拉标识（pid 或行 key），null 表示都收着 */
  let openId: number | string | null = null;

  const sources: HTMLElement[] = [];

  function collapse() {
    if (openId === null) return;
    openId = null;
    resetToken.value += 1;
  }

  function attach(el: HTMLElement | null | undefined) {
    if (!el || sources.includes(el)) return;
    el.addEventListener('scroll', collapse, { passive: true });
    sources.push(el);
  }

  function onVisibleChange(id: number | string, visible: boolean) {
    if (visible) openId = id;
    else if (openId === id) openId = null;
  }

  onBeforeUnmount(() => {
    for (const el of sources) el.removeEventListener('scroll', collapse);
    sources.length = 0;
  });

  return { resetToken, attach, collapse, onVisibleChange };
}
