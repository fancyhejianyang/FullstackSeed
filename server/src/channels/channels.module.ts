import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Ali1688ClientService } from './alibaba1688/ali1688-client.service';
import { Ali1688Controller } from './alibaba1688/ali1688.controller';
import { Ali1688SearchService } from './alibaba1688/ali1688-search.service';
import { Ali1688CollectionService } from './alibaba1688/ali1688-collection.service';
import { ChannelTokenCryptoService } from './channel-token-crypto.service';
import { Shop } from './shops/entities/shop.entity';
import { Ali1688CollectedProduct } from './alibaba1688/entities/ali1688-collected-product.entity';
import { Ali1688CollectionRule } from './alibaba1688/entities/ali1688-collection-rule.entity';
import { Ali1688CollectionRun } from './alibaba1688/entities/ali1688-collection-run.entity';
import { Ali1688BrowserToken } from './alibaba1688/entities/ali1688-browser-token.entity';
import { Ali1688BrowserTokenService } from './alibaba1688/ali1688-browser-token.service';
import { ShopsController } from './shops/shops.controller';
import { ShopsService } from './shops/shops.service';
import { TemuClientService } from './temu/temu-client.service';
import { TemuListingDraft } from './temu/entities/temu-listing-draft.entity';
import { TemuListingDraftService } from './temu/temu-listing-draft.service';
import { TemuListingDraftsController } from './temu/temu-listing-drafts.controller';
import { AiFeatureConfigsModule } from '../ai-feature-configs/ai-feature-configs.module';
import { KnowledgeAiProvidersModule } from '../knowledge-ai-providers/knowledge-ai-providers.module';
import { AiMaterialsModule } from '../ai-materials/ai-materials.module';
import { UploadsModule } from '../uploads/uploads.module';
import { StorageConfigModule } from '../storage-config/storage-config.module';
import { MiaoshouSizeLabelService } from './miaoshou/miaoshou-size-label.service';
import { MiaoshouClientService } from './miaoshou/miaoshou-client.service';
import { MiaoshouAiPrecheckService } from './miaoshou/miaoshou-ai-precheck.service';
import { MiaoshouController } from './miaoshou/miaoshou.controller';
import { MiaoshouTemuFullService } from './miaoshou/miaoshou-temu-full.service';
import { MiaoshouTemuTemplate } from './miaoshou/entities/miaoshou-temu-template.entity';
import { MiaoshouProductResult } from './miaoshou/entities/miaoshou-product-result.entity';
import { MiaoshouProductResultService } from './miaoshou/miaoshou-product-result.service';
import { MiaoshouTemuTemplateService } from './miaoshou/miaoshou-temu-template.service';
import { MiaoshouTemplateMatchService } from './miaoshou/miaoshou-template-match.service';
import { MiaoshouTemplateAutofillService } from './miaoshou/miaoshou-template-autofill.service';
import { TemuSkuNormalizer } from './miaoshou/temu/temu-sku-normalizer';
import { MiaoshouOriginService } from './miaoshou/temu/miaoshou-origin.service';
import { MiaoshouPublishService } from './miaoshou/temu/miaoshou-publish.service';
import { MiaoshouCategoryService } from './miaoshou/temu/miaoshou-category.service';
import { MiaoshouItemNormalizer } from './miaoshou/temu/miaoshou-item-normalizer';
import { MiaoshouSourceNormalizer } from './miaoshou/temu/miaoshou-source-normalizer';

/**
 * 渠道层。
 *
 * 两条业务线，出口各自独立但风格一致：
 * - Temu：卖家中心，管自己的店铺（订单/发货），走 TemuClientService；
 * - 1688：货源平台，做选品采集（搜索/图搜/详情），走 Ali1688ClientService。
 *
 * 后续商品/订单/发货同步会在这里继续加 sync 服务，
 * 但都通过各自的 ClientService 统一出口，不要在业务代码里直接 fetch。
 */
@Module({
  imports: [TypeOrmModule.forFeature([Shop, Ali1688CollectedProduct, Ali1688CollectionRule, Ali1688CollectionRun, Ali1688BrowserToken, TemuListingDraft, MiaoshouTemuTemplate, MiaoshouProductResult]), AiFeatureConfigsModule, KnowledgeAiProvidersModule, AiMaterialsModule, UploadsModule, StorageConfigModule],
  controllers: [ShopsController, Ali1688Controller, TemuListingDraftsController, MiaoshouController],
  providers: [
    ChannelTokenCryptoService,
    TemuClientService,
    Ali1688ClientService,
    Ali1688SearchService,
    Ali1688CollectionService,
    Ali1688BrowserTokenService,
    ShopsService,
    TemuListingDraftService,
    MiaoshouClientService,
    MiaoshouAiPrecheckService,
    MiaoshouTemuFullService,
    MiaoshouTemuTemplateService,
    MiaoshouTemplateMatchService,
    MiaoshouTemplateAutofillService,
    MiaoshouProductResultService,
    MiaoshouSizeLabelService,
    TemuSkuNormalizer,
    MiaoshouOriginService,
    MiaoshouPublishService,
    MiaoshouCategoryService,
    MiaoshouItemNormalizer,
    MiaoshouSourceNormalizer,
  ],
  exports: [
    ChannelTokenCryptoService,
    TemuClientService,
    Ali1688ClientService,
    Ali1688SearchService,
    Ali1688CollectionService,
    ShopsService,
    TemuListingDraftService,
    MiaoshouTemuFullService,
  ],
})
export class ChannelsModule {}
