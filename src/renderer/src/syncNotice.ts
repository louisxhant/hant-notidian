import type { SyncEvent } from '../../main/syncwatch'
import { tr } from './i18n'

export interface Notice { text: string; action?: 'conflicts' | 'settings' | 'reload'; path?: string; warn?: boolean }

/**
 * The message for a sync event. `openPage` is the page being edited and `unsaved` tells whether it
 * has edits not written yet; events about other pages need no message (the page list just refreshes).
 */
export function describeSync(e: SyncEvent, openPage: string | null, unsaved: boolean): Notice | null {
  switch (e.kind) {
    case 'conflicts':
      return { text: tr('OneDrive vừa tạo {n} bản xung đột (tổng {total}). Không có gì bị mất, bạn chọn bản giữ lại.', { n: e.added, total: e.total }), action: 'conflicts', warn: true }
    case 'conflicts-cleared':
      return { text: tr('Đã hết xung đột đồng bộ.') }
    case 'cloud-only':
      return { text: tr('{n} tệp chỉ còn trên đám mây (Files On-Demand): tìm kiếm không đọc được cho đến khi tải về máy.', { n: e.files.length }), action: 'settings', warn: true }
    case 'downloaded':
      return { text: tr('{n} tệp đã được tải về máy.', { n: e.files.length }) }
    case 'long-path':
      return { text: tr('{n} đường dẫn quá dài, Windows giới hạn 260 ký tự nên OneDrive có thể không đồng bộ.', { n: e.paths.length }), action: 'settings', warn: true }
    case 'files-changed':
      return null // the tree is refreshed; nothing to tell
    case 'page-changed':
      if (e.path !== openPage) return null
      // HKB changed it (hant-notidian#86): reloaded at once when nothing is unsaved; a save never overwrites it
      if (e.live) return unsaved ? { text: tr('HKB vừa cập nhật “{path}” trong khi bạn có chỗ chưa lưu. Khi lưu, Notes sẽ cho bạn chọn giữ bản nào.', { path: e.path }), path: e.path, warn: true } : null
      return unsaved
        ? { text: tr('“{path}” vừa được máy khác sửa, trong khi bạn có chỗ chưa lưu. Lưu sẽ ghi đè bản kia (bản cũ vẫn nằm trong lịch sử phiên bản).', { path: e.path }), warn: true }
        : { text: tr('“{path}” vừa được cập nhật từ máy khác.', { path: e.path }), action: 'reload', path: e.path }
  }
}
