import { computed, ref, type ComputedRef, type Ref } from "vue";
import { ElMessage } from "element-plus";
import type UploadImage from "@/components/UploadImage.vue";
import type { UploadRequestOptions } from "@/api/upload";
import {
  uploadAgentImage,
  type AgentImageReference,
  type AgentSessionDetail,
  type AvailableAgentApp,
} from "@/api/agentWorkspace";
import { clipboardImages, imageUploadError } from "./agentClipboard";

/**
 * Agent 消息的图片附件：选择、上传、粘贴。
 *
 * 会话/智能体随时可能被切换，所有异步路径都要核对「上下文版本 + agentId + 是否已销毁」，
 * 旧请求的结果一律丢弃，避免把图片挂到错误的会话上。
 */
export function useAgentMedia(deps: {
  debug: boolean;
  currentApp: ComputedRef<AvailableAgentApp | undefined>;
  selectedAgentId: Ref<string | null>;
  activeSession: Ref<AgentSessionDetail | null>;
  actionBusy: Ref<boolean> | ComputedRef<boolean>;
  debugBusy: ComputedRef<boolean>;
  /** 没有会话时先建一个（媒体选择/上传都会用到） */
  ensureSession: () => Promise<number>;
  /** 发送流程正在建会话时，媒体入口同样要让路 */
  isPreparingSend: () => boolean;
  isDisposed: () => boolean;
}) {
  const showImagePicker = ref(false);
  const uploadBusy = ref(false);
  const imagePickerRef = ref<InstanceType<typeof UploadImage>>();
  const attachedImage = ref<AgentImageReference | null>(null);
  const imagePreview = ref<string | null>("");
  const mediaHint = computed(() =>
    uploadBusy.value
      ? "正在上传图片…"
      : [
          deps.currentApp.value?.mediaCapabilities?.vision
            ? "可直接粘贴一张图片（PNG / JPEG / WebP，≤ 5 MB）"
            : "",
          deps.currentApp.value?.mediaCapabilities?.imageGeneration
            ? "描述生图需求即可生成，可能产生费用，不自动重试"
            : "",
        ]
          .filter(Boolean)
          .join("；"),
  );

  let imageUploadController: AbortController | undefined;
  let mediaContextVersion = 0;
  let preparingMedia = false;
  let previewObjectUrl = "";

  function clearImage() {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
    imagePreview.value = "";
    attachedImage.value = null;
    showImagePicker.value = false;
  }

  /** 会话/智能体切换时重置媒体输入；父组件在此基础上再重置其余忙碌标志 */
  function resetInput() {
    mediaContextVersion += 1;
    preparingMedia = false;
    imageUploadController?.abort();
    imagePickerRef.value?.reset();
    clearImage();
  }

  async function openImagePicker() {
    if (preparingMedia || deps.isPreparingSend() || uploadBusy.value || deps.actionBusy.value || deps.debugBusy.value) return;
    if (showImagePicker.value) {
      showImagePicker.value = false;
      return;
    }
    const context = mediaContextVersion;
    const agentId = deps.selectedAgentId.value;
    preparingMedia = true;
    try {
      await deps.ensureSession();
      if (!deps.isDisposed() && context === mediaContextVersion && agentId === deps.selectedAgentId.value) showImagePicker.value = true;
    } catch { /* 请求层保留创建会话失败反馈。 */ }
    finally { if (context === mediaContextVersion) preparingMedia = false; }
  }

  async function uploadImage(file: File, options?: UploadRequestOptions) {
    const error = imageUploadError(file);
    if (error) {
      throw new Error(error);
    }
    if (uploadBusy.value || deps.actionBusy.value || deps.debugBusy.value)
      throw new Error("请等待当前上传完成");
    if (!deps.currentApp.value?.mediaCapabilities?.vision)
      throw new Error("当前 Agent 未配置图片识别模型");
    const context = mediaContextVersion;
    const agentId = deps.selectedAgentId.value;
    const sessionId = deps.activeSession.value?.id ?? (deps.debug ? await deps.ensureSession() : undefined);
    if (context !== mediaContextVersion || agentId !== deps.selectedAgentId.value || deps.isDisposed()) throw new DOMException("会话已切换", "AbortError");
    if (!sessionId) throw new Error("请先创建会话");
    const controller = new AbortController();
    imageUploadController = controller;
    const cancel = () => controller.abort();
    options?.signal?.addEventListener("abort", cancel, { once: true });
    if (options?.signal?.aborted) cancel();
    uploadBusy.value = true;
    try {
      controller.signal.throwIfAborted();
      const image = await uploadAgentImage(sessionId, file, {
        ...options,
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      if (deps.isDisposed() || context !== mediaContextVersion || deps.activeSession.value?.id !== sessionId)
        throw new Error("会话已切换，请重新上传图片");
      clearImage();
      attachedImage.value = image;
      previewObjectUrl = URL.createObjectURL(file);
      return {
        url: previewObjectUrl,
        fileName: String(image.id),
        originalName: file.name,
        mimeType: image.mimeType,
        size: image.size,
      };
    } finally {
      options?.signal?.removeEventListener("abort", cancel);
      if (imageUploadController === controller) {
        uploadBusy.value = false;
        imageUploadController = undefined;
      }
    }
  }

  async function pasteImage(event: ClipboardEvent) {
    const images = clipboardImages(event.clipboardData);
    if (!images.length) return; // 普通文本粘贴保持原行为；混合图文也保留原生文字粘贴。
    if (!event.clipboardData?.getData("text/plain")) event.preventDefault();
    if (images.length > 1) {
      ElMessage.warning("每条消息支持一张图片，请逐张粘贴");
      return;
    }
    if (preparingMedia || deps.isPreparingSend() || uploadBusy.value || deps.actionBusy.value || deps.debugBusy.value) {
      ElMessage.warning("请等待当前动作完成后再粘贴图片");
      return;
    }
    if (!deps.currentApp.value?.mediaCapabilities?.vision) {
      ElMessage.warning("请先在 Agent 应用中配置当前账号的图片识别模型");
      return;
    }
    if (attachedImage.value) {
      ElMessage.warning("已有待发送图片，请先移除再粘贴，避免覆盖附件");
      return;
    }
    const context = mediaContextVersion;
    const agentId = deps.selectedAgentId.value;
    preparingMedia = true;
    try {
      await deps.ensureSession();
      if (deps.isDisposed() || context !== mediaContextVersion || agentId !== deps.selectedAgentId.value) return;
      const result = await uploadImage(images[0]!, { silentError: true });
      if (deps.isDisposed() || context !== mediaContextVersion || agentId !== deps.selectedAgentId.value) return;
      imagePreview.value = result.url;
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError" && (error as { code?: string }).code !== "ERR_CANCELED") {
        ElMessage.warning(error instanceof Error ? error.message : "图片上传失败，请重试");
      }
    } finally { if (context === mediaContextVersion) preparingMedia = false; }
  }

  return {
    // 状态
    showImagePicker,
    uploadBusy,
    imagePickerRef,
    attachedImage,
    imagePreview,
    mediaHint,
    /** 发送/建会话前核对：媒体上下文未变才算同一次交互 */
    getContextVersion: () => mediaContextVersion,
    isPreparingMedia: () => preparingMedia,
    // 方法
    clearImage,
    resetInput,
    openImagePicker,
    uploadImage,
    pasteImage,
  };
}
