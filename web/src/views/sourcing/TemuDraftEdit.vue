<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, type FormRules } from 'element-plus';
import Dialog from '@/components/Dialog.vue';
import Form, { type FormField } from '@/components/Form.vue';
import Button from '@/components/Button.vue';
import { getTemuListingDraft, updateTemuListingDraft, type TemuListingDraft } from '@/api/sourcing';

type DraftVariant = { sourceSkuId?: string | number | null; sellerSku: string; name: string; specifications: unknown; sourceCost: number | null; salePrice: number | null; stock: number | null; images: string[] };
type DraftAttribute = { name: string; value: string };
const props = defineProps<{ row?: TemuListingDraft | null }>();
const emit = defineEmits<{ success: [] }>();
const visible = defineModel<boolean>('visible', { required: true });
const formRef = ref<InstanceType<typeof Form>>();
const loading = ref(false);
const saving = ref(false);
const form = reactive({ title: '', description: '', categoryId: '', imagesText: '' });
const variants = ref<DraftVariant[]>([]);
const attributes = ref<DraftAttribute[]>([]);
const fields = computed<FormField[]>(() => [
  { prop: 'title', label: 'Temu 商品标题', type: 'textarea', rows: 2 },
  { prop: 'categoryId', label: 'Temu 类目 ID', type: 'input' },
  { prop: 'description', label: '商品描述', type: 'textarea', rows: 5 },
  { prop: 'imagesText', label: '商品图片', type: 'textarea', rows: 3 },
]);
const rules: FormRules = { title: [{ required: true, message: '请输入商品标题', trigger: 'blur' }] };

watch(visible, async (isVisible) => {
  if (!isVisible || !props.row?.id) return;
  loading.value = true;
  try {
    const draft = await getTemuListingDraft(props.row.id);
    const data = draft.listingData ?? {};
    form.title = draft.title ?? '';
    form.description = draft.description ?? '';
    form.categoryId = draft.categoryId ?? '';
    form.imagesText = (Array.isArray(data.images) ? data.images : []).map((item) => typeof item === 'string' ? item : String((item as { url?: unknown }).url ?? '')).filter(Boolean).join('\n');
    variants.value = Array.isArray(data.variants) ? structuredClone(data.variants as DraftVariant[]) : [];
    attributes.value = Array.isArray(data.attributes) ? structuredClone(data.attributes as DraftAttribute[]) : [];
  } finally {
    loading.value = false;
  }
}, { immediate: true });

function addVariant() {
  variants.value.push({ sellerSku: '', name: '', specifications: {}, sourceCost: null, salePrice: null, stock: null, images: [] });
}

function addAttribute() {
  attributes.value.push({ name: '', value: '' });
}

async function handleSave() {
  await formRef.value?.validate();
  if (!props.row?.id) return;
  saving.value = true;
  try {
    const images = Array.from(new Set(form.imagesText.split(/[\r\n]+/).map((item) => item.trim()).filter(Boolean)));
    const listingData = { ...props.row.listingData, title: form.title.trim(), description: form.description.trim(), categoryId: form.categoryId.trim(), images, attributes: attributes.value, variants: variants.value };
    await updateTemuListingDraft(props.row.id, { title: form.title.trim(), description: form.description.trim(), categoryId: form.categoryId.trim(), listingData });
    ElMessage.success('刊登草稿已保存');
    visible.value = false;
    emit('success');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog v-model="visible" title="编辑 Temu 刊登草稿" width="1000px" :confirm-loading="saving" :lock-on-confirm="true" @confirm="handleSave">
    <div v-loading="loading" class="draft-edit">
      <Form ref="formRef" v-model="form" :fields="fields" :rules="rules" label-width="120px" />
      <div class="draft-section">
        <div class="draft-section__head"><strong>商品属性</strong><Button :confirm="false" @click="addAttribute">添加属性</Button></div>
        <el-table :data="attributes" border size="small">
          <el-table-column label="属性名称" min-width="180"><template #default="scope"><el-input v-model="scope.row.name" /></template></el-table-column>
          <el-table-column label="属性值" min-width="220"><template #default="scope"><el-input v-model="scope.row.value" /></template></el-table-column>
          <el-table-column label="操作" width="90"><template #default="scope"><el-button link type="danger" @click="attributes.splice(scope.$index, 1)">移除</el-button></template></el-table-column>
        </el-table>
      </div>
      <div class="draft-section">
        <div class="draft-section__head"><strong>SKU 与售价</strong><Button :confirm="false" @click="addVariant">添加 SKU</Button></div>
        <el-table :data="variants" border size="small">
          <el-table-column label="规格" min-width="170"><template #default="scope"><el-input v-model="scope.row.name" /></template></el-table-column>
          <el-table-column label="商家 SKU" min-width="140"><template #default="scope"><el-input v-model="scope.row.sellerSku" /></template></el-table-column>
          <el-table-column label="1688 参考价" width="120"><template #default="scope"><el-input-number v-model="scope.row.sourceCost" :min="0" :precision="2" controls-position="right" /></template></el-table-column>
          <el-table-column label="Temu 售价" width="140"><template #default="scope"><el-input-number v-model="scope.row.salePrice" :min="0" :precision="2" controls-position="right" /></template></el-table-column>
          <el-table-column label="库存" width="120"><template #default="scope"><el-input-number v-model="scope.row.stock" :min="0" :precision="0" controls-position="right" /></template></el-table-column>
          <el-table-column label="操作" width="80"><template #default="scope"><el-button link type="danger" @click="variants.splice(scope.$index, 1)">移除</el-button></template></el-table-column>
        </el-table>
      </div>
    </div>
  </Dialog>
</template>

<style scoped>
.draft-edit { max-height: 68vh; overflow: auto; padding-right: 8px; }
.draft-section { margin: 18px 0 24px; }
.draft-section__head { display: flex; align-items: center; justify-content: space-between; margin: 0 0 10px; }
</style>
