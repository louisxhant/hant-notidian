/**
 * UI language (per machine, stored in localStorage). Vietnamese is the source language: the Vietnamese
 * text itself is the key, so a string with no translation simply shows in Vietnamese.
 * `{name}` placeholders are filled from the second argument.
 */
export type Lang = 'vi' | 'en' | 'ja'
export const LANGS: { id: Lang; label: string }[] = [{ id: 'vi', label: 'Tiếng Việt' }, { id: 'en', label: 'English' }, { id: 'ja', label: '日本語' }]

type Dict = Record<string, string>

export const EN: Dict = {
  // sidebar
  'Điều hướng workspace': 'Workspace navigation',
  'Chuyển workspace': 'Switch workspace',
  'chỉ trên máy này': 'this computer only',
  'Gỡ khỏi danh sách (không xoá file)': 'Remove from list (files are kept)',
  'Gỡ {path} khỏi danh sách (không xoá file)': 'Remove {path} from the list (files are kept)',
  '+ Thêm / mở workspace…': '+ Add / open workspace…',
  'Lưu trữ & đồng bộ': 'Storage & sync',
  'Mở trong Explorer': 'Show in Explorer',
  'Tìm kiếm': 'Search',
  'Nhật ký hôm nay': "Today's journal",
  '+ Trang mới': '+ New page',
  '+ Database mới': '+ New database',
  '⚠ {n} xung đột cần xử lý': '⚠ {n} conflicts to resolve',
  'Làm mới': 'Refresh',
  'Thùng rác': 'Trash',
  'Cài đặt': 'Settings',
  '✓ Trong thư mục OneDrive': '✓ Inside a OneDrive folder',
  '⚠ Không nằm trong OneDrive': '⚠ Not inside OneDrive',
  // page header / dialogs
  'Lịch sử phiên bản': 'Version history',
  'Xoá trang': 'Delete page',
  'Tên trang mới': 'New page name',
  'Chuyển “{path}” vào thùng rác?': 'Move “{path}” to the trash?',
  'Chọn một trang ở thanh bên hoặc tạo trang mới.': 'Pick a page in the sidebar or create a new one.',
  'Đang soạn…': 'Editing…',
  'Đã lưu vào ổ đĩa': 'Saved to disk',
  'Mở cài đặt': 'Open settings',
  'Tải lại': 'Reload',
  'Đóng thông báo': 'Dismiss notice',
  // settings
  'Giao diện': 'Appearance',
  'Trình soạn thảo': 'Editor',
  'Phím tắt': 'Shortcuts',
  'Xuất / nhập dữ liệu': 'Export / import',
  'Nhóm cài đặt': 'Settings groups',
  'Giao diện lưu theo từng máy, không đồng bộ qua OneDrive.': 'Appearance is stored per computer and is not synced through OneDrive.',
  'Màu nhấn': 'Accent colour',
  'Chế độ': 'Mode',
  'Sáng': 'Light',
  'Tối': 'Dark',
  'Theo hệ thống': 'Follow system',
  'Font nội dung': 'Content font',
  'Độ rộng trang': 'Page width',
  'Hẹp': 'Narrow',
  'Vừa': 'Medium',
  'Rộng': 'Wide',
  'Tràn màn hình': 'Full width',
  'Thanh bên gọn': 'Compact sidebar',
  'Cỡ chữ ({n}px)': 'Font size ({n}px)',
  'Ngôn ngữ giao diện': 'Interface language',
  'Khôi phục mặc định': 'Restore defaults',
  'Tạo snapshot ngay': 'Create snapshot now',
  'Mở thư mục snapshot': 'Open snapshot folder',
  'Snapshot hằng tuần': 'Weekly snapshots',
  'Nhập từ ứng dụng khác': 'Import from other apps',
  'Xuất theo phạm vi': 'Export by scope',
  'Toàn bộ workspace': 'Whole workspace',
  'Kiểu liên kết trang': 'Page link style',
  'Thư mục đính kèm': 'Attachments folder',
  'Kiểm tra chính tả': 'Spell check',
  // generic
  'Xoá': 'Delete',
  'Huỷ': 'Cancel',
  'Lưu': 'Save',
  'Đóng': 'Close',
  'Khôi phục': 'Restore'
}

export const JA: Dict = {
  'Điều hướng workspace': 'ワークスペースのナビゲーション',
  'Chuyển workspace': 'ワークスペースを切り替え',
  'chỉ trên máy này': 'このPCのみ',
  'Gỡ khỏi danh sách (không xoá file)': 'リストから外す（ファイルは削除されません）',
  'Gỡ {path} khỏi danh sách (không xoá file)': '{path} をリストから外す（ファイルは削除されません）',
  '+ Thêm / mở workspace…': '+ ワークスペースを追加 / 開く…',
  'Lưu trữ & đồng bộ': '保存と同期',
  'Mở trong Explorer': 'エクスプローラーで開く',
  'Tìm kiếm': '検索',
  'Nhật ký hôm nay': '今日のジャーナル',
  '+ Trang mới': '+ 新しいページ',
  '+ Database mới': '+ 新しいデータベース',
  '⚠ {n} xung đột cần xử lý': '⚠ 解決が必要な競合 {n} 件',
  'Làm mới': '更新',
  'Thùng rác': 'ごみ箱',
  'Cài đặt': '設定',
  '✓ Trong thư mục OneDrive': '✓ OneDrive フォルダー内',
  '⚠ Không nằm trong OneDrive': '⚠ OneDrive の外にあります',
  'Lịch sử phiên bản': 'バージョン履歴',
  'Xoá trang': 'ページを削除',
  'Tên trang mới': '新しいページの名前',
  'Chuyển “{path}” vào thùng rác?': '「{path}」をごみ箱に移動しますか？',
  'Chọn một trang ở thanh bên hoặc tạo trang mới.': 'サイドバーでページを選ぶか、新しいページを作成してください。',
  'Đang soạn…': '編集中…',
  'Đã lưu vào ổ đĩa': 'ディスクに保存しました',
  'Mở cài đặt': '設定を開く',
  'Tải lại': '再読み込み',
  'Đóng thông báo': '通知を閉じる',
  'Giao diện': '外観',
  'Trình soạn thảo': 'エディター',
  'Phím tắt': 'ショートカット',
  'Xuất / nhập dữ liệu': 'エクスポート / インポート',
  'Nhóm cài đặt': '設定のグループ',
  'Giao diện lưu theo từng máy, không đồng bộ qua OneDrive.': '外観の設定はPCごとに保存され、OneDrive では同期されません。',
  'Màu nhấn': 'アクセントカラー',
  'Chế độ': 'モード',
  'Sáng': 'ライト',
  'Tối': 'ダーク',
  'Theo hệ thống': 'システムに合わせる',
  'Font nội dung': '本文のフォント',
  'Độ rộng trang': 'ページの幅',
  'Hẹp': '狭い',
  'Vừa': '標準',
  'Rộng': '広い',
  'Tràn màn hình': '全幅',
  'Thanh bên gọn': 'コンパクトなサイドバー',
  'Cỡ chữ ({n}px)': '文字サイズ ({n}px)',
  'Ngôn ngữ giao diện': '表示言語',
  'Khôi phục mặc định': '初期設定に戻す',
  'Tạo snapshot ngay': '今すぐスナップショットを作成',
  'Mở thư mục snapshot': 'スナップショットのフォルダーを開く',
  'Snapshot hằng tuần': '毎週のスナップショット',
  'Nhập từ ứng dụng khác': '他のアプリからインポート',
  'Xuất theo phạm vi': '範囲を指定してエクスポート',
  'Toàn bộ workspace': 'ワークスペース全体',
  'Kiểu liên kết trang': 'ページリンクの形式',
  'Thư mục đính kèm': '添付ファイルのフォルダー',
  'Kiểm tra chính tả': 'スペルチェック',
  'Xoá': '削除',
  'Huỷ': 'キャンセル',
  'Lưu': '保存',
  'Đóng': '閉じる',
  'Khôi phục': '復元'
}

const DICTS: Record<Lang, Dict> = { vi: {}, en: EN, ja: JA }

let current: Lang = 'vi'
export function detectLang(stored: string | null | undefined): Lang {
  return stored === 'en' || stored === 'ja' || stored === 'vi' ? stored : 'vi'
}
export const getLang = (): Lang => current
export function setLang(l: Lang): void {
  current = l
  try { localStorage.setItem('lang', l) } catch { /* private mode: keep it for this session only */ }
  if (typeof document !== 'undefined') document.documentElement.lang = l
}
export function loadLang(): Lang {
  let s: string | null = null
  try { s = localStorage.getItem('lang') } catch { /* ignore */ }
  current = detectLang(s)
  if (typeof document !== 'undefined') document.documentElement.lang = current
  return current
}

/** Translate a Vietnamese source string; unknown strings stay Vietnamese. */
export function tr(vi: string, vars?: Record<string, string | number>, lang: Lang = current): string {
  const s = DICTS[lang][vi] ?? vi
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s
}
