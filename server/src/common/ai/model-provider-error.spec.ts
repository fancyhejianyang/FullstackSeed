import {
  MODEL_ACCOUNT_ARREARS_MESSAGE,
  modelBillingErrorMessage,
} from './model-provider-error';

describe('modelBillingErrorMessage', () => {
  it('识别阿里云百炼的 Arrearage 欠费错误', () => {
    expect(
      modelBillingErrorMessage({
        code: 'Arrearage',
        message:
          'Access denied, please make sure your account is in good standing.',
      }),
    ).toBe(MODEL_ACCOUNT_ARREARS_MESSAGE);
  });

  it('识别字符串形式的账号状态错误', () => {
    expect(
      modelBillingErrorMessage(
        'HTTP 400: Arrearage: Access denied, please make sure your account is in good standing.',
      ),
    ).toBe(MODEL_ACCOUNT_ARREARS_MESSAGE);
  });

  it('普通参数错误不误判为欠费', () => {
    expect(
      modelBillingErrorMessage({
        code: 'InvalidParameter',
        message: 'The size parameter is invalid.',
      }),
    ).toBeNull();
  });
});
