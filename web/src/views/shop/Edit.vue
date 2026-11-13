<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, type FormRules } from 'element-plus';
import Dialog from '@/components/Dialog.vue';
import Form, { type FormField } from '@/components/Form.vue';
import { createShop, updateShop, type ChannelShop, type ChannelShopForm } from '@/api/channelShop';

const props = defineProps<{ row?: ChannelShop | null }>();
const emit = defineEmits<{ success: [] }>();
const visible = defineModel<boolean>('visible', { required: true });
const formRef = ref<InstanceType<typeof Form>>();
const saving = ref(false);
const form = reactive<ChannelShopForm>({ name: '', region: 'us', mallId: '', appKey: '', appSecret: '', accessToken: '' });
const fields = computed<FormField[]>(() => [
  { prop: 'name', label: '店铺名称', type: 'input' },
  { prop: 'region', label: '站点', type: 'select', options: [
    { value: 'us', label: '美国站' }, { value: 'eu', label: '欧区站' }, { value: 'global', label: '全球站' },
  ] },
  { prop: 'mallId', label: 'Mall ID', type: 'input' },
  { prop: 'appKey', label: 'App Key', type: 'input' },
  { prop: 'appSecret', label: 'App Secret', type: 'input', inputMode: 'password' },
  { prop: 'accessToken', label: 'Access Token', type: 'input', inputMode: 'password' },
]);
const rules: FormRules = { name: [{ required: true, message: '请输入店铺名称', trigger: 'blur' }] };

watch(visible, (open) => {
  if (!open) return;
  form.name = props.row?.name ?? '';
  form.region = props.row?.region ?? 'us';
  form.mallId = props.row?.mallId ?? '';
  form.appKey = props.row?.appKey ?? '';
  form.appSecret = '';
  form.accessToken = '';
});

async function handleSubmit() {
  await formRef.value?.validate();
  saving.value = true;
  try {
    const payload = { ...form, name: form.name.trim(), mallId: form.mallId?.trim(), appKey: form.appKey?.trim(), appSecret: form.appSecret?.trim() || undefined, accessToken: form.accessToken?.trim() || undefined };
    if (props.row?.id) {
      await updateShop(props.row.id, payload);
      ElMessage.success('店铺已更新');
    } else {
      await createShop(payload);
      ElMessage.success('店铺已添加');
    }
    visible.value = false;
    emit('success');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog v-model="visible" :title="props.row ? '编辑 Temu 店铺' : '添加 Temu 店铺'" width="760px" :confirm-loading="saving" :lock-on-confirm="true" @confirm="handleSubmit">
    <Form ref="formRef" v-model="form" :fields="fields" :rules="rules" label-width="120px" />
  </Dialog>
</template>
