/**
 * Backend message catalog for shop-facing text (Restaurant POS plan, Step 11).
 *
 * The API normally returns data, not prose; this covers the labels the server
 * itself renders or hands to the receipt/notification templates. The web app
 * keeps its own richer catalog, but both use the same language codes and the
 * same "fall back to English" rule, so a missing key never blanks a receipt.
 */
export type SupportedLocale = 'en' | 'ja';

const en = {
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.print': 'Print',
  'common.reprint': 'Reprint',

  'auth.signIn': 'Sign in',
  'auth.signUp': 'Create account',
  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.forgotPassword': 'Forgot password?',
  'auth.resetPassword': 'Reset password',
  'auth.signOut': 'Sign out',

  'dining.dineIn': 'Dine in',
  'dining.takeaway': 'Takeaway',
  'dining.table': 'Table',
  'dining.openCheck': 'Open check',
  'dining.splitBill': 'Split bill',
  'dining.checkout': 'Checkout',

  'kitchen.new': 'New',
  'kitchen.accepted': 'Accepted',
  'kitchen.preparing': 'Preparing',
  'kitchen.ready': 'Ready',
  'kitchen.served': 'Served',
  'kitchen.voided': 'Cancelled',

  'errors.unauthorized': 'Please sign in again.',
  'errors.forbidden': 'You do not have permission to do that.',
  'errors.notFound': 'Not found.',
  'errors.badRequest': 'That request could not be completed.',
  'errors.conflict': 'That action conflicts with the current state.',
  'errors.validation': 'Please check the values and try again.',
  'errors.server': 'Something went wrong. Please try again.',

  'notifications.lowStock': 'Low stock',
  'notifications.expiring': 'Expiring soon',
  'notifications.general': 'Notice',

  'receipt.subtotal': 'Subtotal',
  'receipt.discount': 'Discount',
  'receipt.tax': 'Tax',
  'receipt.serviceCharge': 'Service charge',
  'receipt.packagingFee': 'Packaging',
  'receipt.tip': 'Tip',
  'receipt.total': 'Total',
  'receipt.paid': 'Paid',
  'receipt.change': 'Change',
  'receipt.cash': 'Cash',
  'receipt.card': 'Card',
  'receipt.mobile': 'Mobile',
  'receipt.credit': 'Credit',
  'receipt.thankYou': 'Thank you',
} as const;

export type MessageKey = keyof typeof en;

const ja: Record<MessageKey, string> = {
  'common.save': '保存',
  'common.cancel': 'キャンセル',
  'common.close': '閉じる',
  'common.print': '印刷',
  'common.reprint': '再印刷',

  'auth.signIn': 'サインイン',
  'auth.signUp': 'アカウント作成',
  'auth.email': 'メールアドレス',
  'auth.password': 'パスワード',
  'auth.forgotPassword': 'パスワードをお忘れですか？',
  'auth.resetPassword': 'パスワードを再設定',
  'auth.signOut': 'サインアウト',

  'dining.dineIn': '店内飲食',
  'dining.takeaway': 'テイクアウト',
  'dining.table': 'テーブル',
  'dining.openCheck': '伝票を開く',
  'dining.splitBill': 'お会計を分割',
  'dining.checkout': '会計',

  'kitchen.new': '新規',
  'kitchen.accepted': '受付済み',
  'kitchen.preparing': '調理中',
  'kitchen.ready': '提供準備完了',
  'kitchen.served': '提供済み',
  'kitchen.voided': 'キャンセル',

  'errors.unauthorized': 'もう一度サインインしてください。',
  'errors.forbidden': 'この操作を行う権限がありません。',
  'errors.notFound': '見つかりません。',
  'errors.badRequest': 'リクエストを完了できませんでした。',
  'errors.conflict': '現在の状態と競合する操作です。',
  'errors.validation': '入力内容を確認して、もう一度お試しください。',
  'errors.server': '問題が発生しました。もう一度お試しください。',

  'notifications.lowStock': '在庫不足',
  'notifications.expiring': '期限切れ間近',
  'notifications.general': 'お知らせ',

  'receipt.subtotal': '小計',
  'receipt.discount': '割引',
  'receipt.tax': '消費税',
  'receipt.serviceCharge': 'サービス料',
  'receipt.packagingFee': '包装料',
  'receipt.tip': 'チップ',
  'receipt.total': '合計',
  'receipt.paid': 'お支払い額',
  'receipt.change': 'お釣り',
  'receipt.cash': '現金',
  'receipt.card': 'カード',
  'receipt.mobile': 'モバイル決済',
  'receipt.credit': '掛け売り',
  'receipt.thankYou': 'ありがとうございました',
};

export const MESSAGES: Record<SupportedLocale, Record<MessageKey, string>> = {
  en,
  ja,
};

/** `ja-JP`, `ja`, and `JA_jp` all resolve to the Japanese catalog. */
export function normalizeLocale(locale?: string | null): SupportedLocale {
  return locale?.trim().toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

/**
 * Translate a key, substituting `{name}` placeholders. Unknown keys return
 * the key itself so a missing string is visible in QA instead of rendering
 * an empty receipt line.
 */
export function t(
  locale: string | null | undefined,
  key: MessageKey,
  vars: Record<string, string | number> = {},
): string {
  const catalog = MESSAGES[normalizeLocale(locale)];
  const template = catalog[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name)
      ? String(vars[name])
      : `{${name}}`,
  );
}
